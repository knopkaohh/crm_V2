import express from 'express';
import { Prisma } from '@prisma/client';
import { authenticate, AuthRequest, requireRole } from '../middleware/auth';
import { sendNotification, broadcastOrderUpdate, broadcastLeadUpdate } from '../utils/socket';
import { generateInvoicePDF } from '../utils/generate-invoice';
import { prisma } from '../utils/prisma';
import { generateOrderNumber } from '../utils/order-utils';
import { containsFilters, searchTokenVariants } from '../utils/client-search';
import { canonicalOrderSource } from '../utils/order-source';
import { notifyAllUsersAboutNewOrder } from '../utils/telegram';
import { canAccessLeadByManager } from '../utils/leads-access';
import {
  andWhere,
  isIsolatedRole,
  ISOLATED_ROLE,
  orderListScope,
  rejectIfClientHidden,
  rejectIfOrderHidden,
} from '../utils/isolated-access';
import { parseNotificationSettings } from '../utils/notification-settings';
import {
  formatDesignInDevelopmentNotification,
  formatNewOrderNotification,
  formatOrderReadyNotification,
  NEW_ORDER_PUSH_OPTIONS,
  orderEnteredDesignDevelopment,
} from '../utils/order-notifications';
import { getDesignTechnologistUserId } from '../utils/notification-users';

const router = express.Router();

/** По текущей бизнес-логике раздел "Заказы" открыт для всех ролей без ограничений по owner. */
function canMutateOrder(_req: AuthRequest, _managerId: string): boolean {
  return true;
}

async function recalcOrderTotalAmount(orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true },
  });
  if (!order) return;
  const totalAmount = order.items.reduce((sum, it) => sum + Number(it.price), 0);
  await prisma.order.update({
    where: { id: orderId },
    data: { totalAmount },
  });
}

// Получить все заказы
router.get('/', authenticate, async (req, res) => {
  try {
    const { status, managerId, clientId, search, page = '1', limit = '100', forAccounting, kind } = req.query;
    const pageNum = parseInt(page as string, 10);
    const maxLimit = forAccounting === 'true' || forAccounting === '1' ? 500 : 200;
    const limitNum = Math.min(parseInt(limit as string, 10) || 100, maxLimit);
    const skip = (pageNum - 1) * limitNum;

    const where: any = {};

    // Применяем фильтры из query параметров.
    if (status) {
      where.status = status;
    }

    if (managerId) {
      where.managerId = managerId as string;
    }

    if (clientId) {
      where.clientId = clientId as string;
    }

    const kindValue = String(kind || '').toUpperCase();
    if (kindValue === 'SAMPLE') {
      where.kind = 'SAMPLE';
    } else if (kindValue !== 'ALL') {
      where.kind = 'ORDER';
    }

    // Поиск по номеру заказа, клиенту или менеджеру
    // Если есть поиск, добавляем OR условия через AND
    if (search && typeof search === 'string') {
      const tokens = search.trim().split(/\s+/).filter(Boolean);
      const tokenConditions = tokens.map((token) => {
        const filters = containsFilters(searchTokenVariants(token));
        return {
          OR: filters.flatMap((filter) => [
            { orderNumber: filter },
            { brand: filter },
            { organization: filter },
            { client: { name: filter } },
            { client: { company: filter } },
            { client: { organization: filter } },
            { manager: { firstName: filter } },
            { manager: { lastName: filter } },
          ]),
        };
      });
      if (tokenConditions.length > 0) {
        const filters = { ...where };
        for (const key of Object.keys(where)) delete where[key];
        where.AND = [filters, ...tokenConditions];
      }
    }

    const scopedWhere = andWhere(where, await orderListScope(req as AuthRequest));

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where: scopedWhere,
        select: {
          id: true,
          orderNumber: true,
          status: true,
          kind: true,
          brand: true,
          organization: true,
          totalAmount: true,
          deadline: true,
          notes: true,
          source: true,
          paymentType: true,
          prepayment: true,
          postpayment: true,
          paymentStatus: true,
        designTakenAt: true,
        designTakenBy: true,
        designStage: true,
        designNeedsRevision: true,
        designComments: true,
        designChatUrl: true,
        designChatType: true,
        description: true,
        createdAt: true,
        updatedAt: true,
        clientId: true,
          managerId: true,
          creatorId: true,
          client: {
            select: {
              id: true,
              name: true,
              phone: true,
              company: true,
              organization: true,
              contactMethod: true,
              telegram: true,
            },
          },
          manager: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
            },
          },
          creator: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
            },
          },
          items: {
            select: {
              id: true,
              name: true,
              quantity: true,
              price: true,
              notes: true,
              material: true,
              desiredDeadline: true,
              productionStartDate: true,
              productionEndDate: true,
            },
            orderBy: { createdAt: 'asc' },
          },
          _count: {
            select: {
              comments: true,
              files: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limitNum,
      }),
      prisma.order.count({ where: scopedWhere }),
    ]);

    res.json({
      data: orders,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    console.error('Get orders error:', error);
    console.error('Error details:', {
      message: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
    });
    res.status(500).json({ 
      error: 'Ошибка при получении заказов',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

// Менеджеры с заказами в CRM (для фильтров и назначения задач)
router.get('/managers', authenticate, async (req: AuthRequest, res) => {
  try {
    if (isIsolatedRole(req.userRole)) {
      const me = await prisma.user.findUnique({
        where: { id: req.userId },
        select: { id: true, firstName: true, lastName: true },
      });
      return res.json(me ? [me] : []);
    }

    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        assignedOrders: { some: {} },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        role: true,
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    res.json(
      users
        .filter((user) => user.role !== ISOLATED_ROLE)
        .map(({ id, firstName, lastName }) => ({ id, firstName, lastName })),
    );
  } catch (error) {
    console.error('Get order managers error:', error);
    res.status(500).json({ error: 'Ошибка при загрузке списка менеджеров' });
  }
});

// Образцы, которые ещё не ушли в производство. Бейдж на кнопке «Образцы».
router.get('/samples/open-count', authenticate, async (req: AuthRequest, res) => {
  try {
    const count = await prisma.order.count({
      where: andWhere(
        {
          kind: 'SAMPLE',
          status: { in: ['NEW_ORDER', 'DESIGN_APPROVAL', 'AWAITING_MATERIALS'] },
        },
        await orderListScope(req),
      ),
    });
    res.json({ count });
  } catch (error) {
    console.error('Sample open count error:', error);
    res.status(500).json({ error: 'Ошибка при подсчёте образцов' });
  }
});

// Генерация PDF счета (выше /:id, чтобы не перехватывалось общим маршрутом)
router.get('/:id/invoice', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    if (await rejectIfOrderHidden(req, res, id)) return;

    const order = await prisma.order.findUnique({
      where: { id },
      select: {
        id: true,
        managerId: true,
        orderNumber: true,
        brand: true,
        organization: true,
        totalAmount: true,
        client: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
            company: true,
            organization: true,
            address: true,
            contactMethod: true,
            telegram: true,
          },
        },
        manager: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        items: {
          select: {
            id: true,
            name: true,
            quantity: true,
            price: true,
            notes: true,
            material: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!order) {
      return res.status(404).json({ error: 'Заказ не найден' });
    }

    const rawTimeout = parseInt(process.env.INVOICE_GENERATION_TIMEOUT_MS || '90000', 10);
    const timeoutMs = Math.min(Math.max(Number.isFinite(rawTimeout) ? rawTimeout : 90000, 5000), 300000);

    const pdfBuffer = await Promise.race([
      generateInvoicePDF({
        order: order as any,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                `Генерация счёта превысила ${timeoutMs} мс (увеличьте INVOICE_GENERATION_TIMEOUT_MS или используйте INVOICE_SIMPLE_FIRST=1 / INVOICE_SIMPLE_PDF=1)`,
              ),
            ),
          timeoutMs,
        ),
      ),
    ]);

    const today = new Date();
    const formattedDate = today.toLocaleDateString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const fileName = `Счёт №${order.orderNumber} от ${formattedDate}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    res.send(pdfBuffer);
  } catch (error: any) {
    console.error('Generate invoice error:', error);
    console.error('Error details:', {
      message: error?.message,
      stack: error?.stack,
    });
    res.status(500).json({
      error: 'Ошибка при генерации счета',
      details: error?.message || 'Неизвестная ошибка',
    });
  }
});

// Получить заказ по ID
router.get('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    if (await rejectIfOrderHidden(req, res, id)) return;

    const order = await prisma.order.findUnique({
      where: { id },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        kind: true,
        brand: true,
        organization: true,
        totalAmount: true,
        deadline: true,
        notes: true,
        source: true,
        paymentType: true,
        prepayment: true,
        postpayment: true,
        paymentStatus: true,
        designTakenAt: true,
        designTakenBy: true,
        designStage: true,
        designNeedsRevision: true,
        designComments: true,
        designChatUrl: true,
        designChatType: true,
        description: true,
        deliveredAt: true,
        createdAt: true,
        updatedAt: true,
        clientId: true,
        managerId: true,
        creatorId: true,
        client: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
            company: true,
            organization: true,
            address: true,
            contactMethod: true,
            telegram: true,
          },
        },
        manager: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        creator: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        designTakenByUser: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        items: {
          select: {
            id: true,
            name: true,
            quantity: true,
            price: true,
            notes: true,
            material: true,
            designCount: true,
            baseColor: true,
            baseColorCustom: true,
            printColor: true,
            printColorCustom: true,
            cutting: true,
            centerFold: true,
            freeEdge: true,
            postProcessing: true,
            coating: true,
            singleSidedPrint: true,
            doubleSidedPrint: true,
            density: true,
            bagColor: true,
            sliderColor: true,
            foiling: true,
            handles: true,
            productBase: true,
            stickerShape: true,
            lamination: true,
            desiredDeadline: true,
            productionComments: true,
            productionStartDate: true,
            productionEndDate: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        comments: {
          select: {
            id: true,
            content: true,
            createdAt: true,
            userId: true,
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        files: {
          select: {
            id: true,
            filename: true,
            originalName: true,
            mimeType: true,
            size: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!order) {
      return res.status(404).json({ error: 'Заказ не найден' });
    }

    res.json(order);
  } catch (error) {
    console.error('Get order error:', error);
    res.status(500).json({ error: 'Ошибка при получении заказа' });
  }
});

// Создать заказ
router.post('/', authenticate, async (req: AuthRequest, res) => {
  try {
    const { clientId, managerId, items, deadline, notes, orderNumber: providedOrderNumber, paymentType, prepayment, postpayment, source, leadId, description, brand, organization, kind } = req.body;

    if (!clientId || !items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Клиент и позиции заказа обязательны' });
    }

    if (await rejectIfClientHidden(req, res, clientId)) return;
    const resolvedManagerId = isIsolatedRole(req.userRole) ? req.userId! : (managerId || req.userId!);

    // Расчет общей суммы - price уже содержит итоговую стоимость позиции
    const totalAmount = items.reduce(
      (sum: number, item: any) => sum + parseFloat(item.price || 0),
      0
    );

    const brandText = typeof brand === 'string' ? brand.trim() : '';
    if (!brandText) {
      return res.status(400).json({ error: 'Укажите название бренда' });
    }

    const isSample = kind === 'SAMPLE';
    const withSampleSuffix = (value: string) => (/-O$/i.test(value) ? value.replace(/-O$/i, '-O') : `${value}-O`);

    // Использовать переданный номер заказа или сгенерировать новый.
    // У образца к номеру всегда добавляется суффикс -O: PG-1111 становится PG-1111-O.
    let orderNumber = typeof providedOrderNumber === 'string' ? providedOrderNumber.trim() : '';
    if (!orderNumber) {
      orderNumber = await generateOrderNumber();
    }
    if (isSample) orderNumber = withSampleSuffix(orderNumber);
    const existingOrder = await prisma.order.findUnique({
      where: { orderNumber },
    });
    if (existingOrder) {
      orderNumber = await generateOrderNumber();
      if (isSample) orderNumber = withSampleSuffix(orderNumber);
    }

    const orderData: any = {
      clientId,
      managerId: resolvedManagerId,
      creatorId: req.userId!,
      orderNumber,
      totalAmount: totalAmount,
      deadline: deadline ? new Date(deadline) : null,
      notes: notes || null,
      source: canonicalOrderSource(source),
      description: description || null,
      brand: brandText,
      organization: organization ? String(organization).trim() : null,
      kind: isSample ? 'SAMPLE' : 'ORDER',
      status: 'NEW_ORDER',
      items: {
        create: items.map((item: any) => ({
          name: item.name || 'Позиция без названия',
          quantity: parseInt(item.quantity) || 1,
          price: parseFloat(item.price) || 0, // price уже содержит итоговую стоимость позиции
          notes: item.notes || null,
          material:
            item.material !== undefined && item.material !== null
              ? String(item.material).trim() || null
              : null,
          desiredDeadline: item.desiredDeadline ? new Date(item.desiredDeadline) : null,
        })),
      },
    };

    // Добавляем форму оплаты
    if (paymentType) {
      orderData.paymentType = paymentType;
      if (paymentType === 'PARTIAL') {
        if (prepayment) orderData.prepayment = parseFloat(prepayment);
        if (postpayment) orderData.postpayment = parseFloat(postpayment);
      }
    }

    const order = await prisma.order.create({
      data: orderData,
      include: {
        client: true,
        manager: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        creator: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        items: true,
      },
    });

    // Уведомление о новом заказе — всем активным пользователям (с учётом настроек).
    // Заказ изолированного кабинета команде не рассылается.
    if (!isIsolatedRole(req.userRole)) {
    const allUsers = await prisma.user.findMany({
      where: { isActive: true },
      select: { id: true, notificationSettings: true, role: true },
    });

    const { title: newOrderTitle, message: newOrderMessage } =
      formatNewOrderNotification({
        creatorFirstName: order.creator.firstName,
        creatorLastName: order.creator.lastName,
        orderNumber: order.orderNumber,
        totalAmount: Number(order.totalAmount),
      });

    const newOrderLink = `/orders/${order.id}`;
    const newOrderPush = {
      tag: `${NEW_ORDER_PUSH_OPTIONS.tagPrefix}-${order.id}`,
      sound: NEW_ORDER_PUSH_OPTIONS.sound,
      vibrate: NEW_ORDER_PUSH_OPTIONS.vibrate,
    };

    await Promise.all(
      allUsers
        .filter((user) => {
          if (user.role === ISOLATED_ROLE) return false;
          const settings = parseNotificationSettings(user.notificationSettings);
          return settings.enabled !== false && settings.order.created !== false;
        })
        .map((user) =>
          sendNotification(
            user.id,
            newOrderTitle,
            newOrderMessage,
            'order',
            newOrderLink,
            newOrderPush
          )
        )
    );

    // Уведомление в Telegram всем пользователям, у которых подключен Telegram
    const managerFullName = `${order.manager.firstName} ${order.manager.lastName}`;
    await notifyAllUsersAboutNewOrder({
      orderId: order.id,
      orderNumber: order.orderNumber,
      totalAmount: Number(order.totalAmount),
      managerFullName,
    });

    broadcastOrderUpdate(order.id, order);
    }

    // Если заказ создан из лида, автоматически закрываем лид
    if (leadId) {
      console.log('Attempting to close lead:', leadId, 'User role:', req.userRole, 'User ID:', req.userId);
      try {
        const lead = await prisma.lead.findUnique({
          where: { id: leadId },
          include: {
            client: true,
            manager: true,
          },
        });

        if (!lead) {
          console.error('Lead not found:', leadId);
        } else if (!canAccessLeadByManager(req, lead.managerId)) {
          console.error('Order creation: no access to close lead', leadId);
        } else {
          console.log('Lead found:', lead.id, 'Manager ID:', lead.managerId);

          await prisma.$transaction(async (tx) => {
            // Создаем запись в закрытых контактах
            const closedContact = await tx.closedContact.create({
              data: {
                leadId: lead.id,
                clientId: lead.clientId,
                managerId: lead.managerId,
                clientName: lead.client?.name || 'Неизвестный клиент',
                clientPhone: lead.client?.phone,
                source: lead.source,
                reason: 'Заказ оформлен',
                notes: lead.description || undefined,
              },
            });

            console.log('Closed contact created:', closedContact.id);

            // Удаляем лид
            await tx.lead.delete({
              where: { id: lead.id },
            });

            console.log('Lead deleted successfully:', lead.id);
          });

          // Отправляем уведомление о закрытии лида через WebSocket
          if (!isIsolatedRole(req.userRole)) {
            broadcastLeadUpdate(lead.id, { deleted: true, closedContact: true });
          }
        }
      } catch (leadCloseError: any) {
        // Логируем ошибку, но не прерываем создание заказа
        console.error('Failed to close lead after order creation:', leadCloseError);
        console.error('Error details:', {
          message: leadCloseError?.message,
          code: leadCloseError?.code,
          meta: leadCloseError?.meta,
          stack: leadCloseError?.stack,
        });
      }
    } else {
      console.log('No leadId provided in order creation request');
    }

    res.status(201).json(order);
  } catch (error: any) {
    console.error('Create order error:', error);
    console.error('Error details:', {
      message: error?.message,
      code: error?.code,
      meta: error?.meta,
      stack: error?.stack,
    });
    res.status(500).json({ 
      error: 'Ошибка при создании заказа',
      details: error?.message || 'Неизвестная ошибка',
    });
  }
});

// Обновить заказ
router.put('/:id', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    if (await rejectIfOrderHidden(req, res, id)) return;
    const {
      status,
      deadline,
      notes,
      designComments,
      takeDesign,
      designApproved,
      sendForApproval,
      description,
      source,
      designStage,
      designNeedsRevision,
      designChatUrl,
      designChatType,
      items: itemsPayload,
      orderNumber: bodyOrderNumber,
      paymentStatus,
      prepayment,
      brand,
      organization,
      managerId: bodyManagerId,
    } = req.body;

    const existingOrder = await prisma.order.findUnique({
      where: { id },
      include: {
        manager: true,
        client: true,
        creator: { select: { firstName: true, lastName: true } },
      },
    });

    if (!existingOrder) {
      return res.status(404).json({ error: 'Заказ не найден' });
    }

    const updateData: any = {};
    if (status !== undefined) updateData.status = status;
    if (deadline !== undefined) updateData.deadline = deadline ? new Date(deadline) : null;
    if (notes !== undefined) updateData.notes = notes;
    if (designComments !== undefined) updateData.designComments = designComments;
    if (description !== undefined) updateData.description = description;
    if (source !== undefined) updateData.source = canonicalOrderSource(source);
    if (bodyManagerId !== undefined) {
      const nextManagerId = String(bodyManagerId || '').trim();
      if (!nextManagerId) {
        return res.status(400).json({ error: 'Укажите менеджера' });
      }
      const nextManager = await prisma.user.findUnique({
        where: { id: nextManagerId },
        select: { id: true, isActive: true },
      });
      if (!nextManager || !nextManager.isActive) {
        return res.status(400).json({ error: 'Менеджер не найден' });
      }
      updateData.managerId = nextManagerId;
    }
    if (brand !== undefined) updateData.brand = brand ? String(brand).trim() : null;
    if (organization !== undefined) updateData.organization = organization ? String(organization).trim() : null;
    if (designStage !== undefined) updateData.designStage = designStage;
    if (designNeedsRevision !== undefined) updateData.designNeedsRevision = Boolean(designNeedsRevision);

    const orderTotalAmount = Number(existingOrder.totalAmount);

    if (paymentStatus !== undefined) {
      const allowed = ['UNPAID', 'PARTIAL', 'PAID'];
      const next = String(paymentStatus).toUpperCase();
      if (!allowed.includes(next)) {
        return res.status(400).json({ error: 'Недопустимый статус оплаты' });
      }
      updateData.paymentStatus = next;
      if (next === 'UNPAID') {
        updateData.prepayment = null;
      } else if (next === 'PAID') {
        updateData.prepayment = orderTotalAmount;
      } else if (next === 'PARTIAL' && prepayment === undefined) {
        const existingPaid = Number(existingOrder.prepayment ?? 0);
        if (existingPaid <= 0 || existingPaid >= orderTotalAmount) {
          return res.status(400).json({ error: 'Укажите сумму частичной оплаты' });
        }
      }
    }

    if (prepayment !== undefined) {
      if (prepayment === null || prepayment === '') {
        updateData.prepayment = null;
      } else {
        const amount = parseFloat(String(prepayment));
        if (Number.isNaN(amount) || amount < 0) {
          return res.status(400).json({ error: 'Некорректная сумма оплаты' });
        }
        if (amount > orderTotalAmount) {
          return res.status(400).json({ error: 'Сумма оплаты не может превышать сумму заказа' });
        }
        updateData.prepayment = amount;
        const effectiveStatus =
          updateData.paymentStatus ??
          (paymentStatus !== undefined
            ? String(paymentStatus).toUpperCase()
            : (existingOrder as { paymentStatus?: string }).paymentStatus ?? 'UNPAID');
        if (effectiveStatus === 'PARTIAL') {
          if (amount <= 0) {
            return res.status(400).json({ error: 'Укажите сумму частичной оплаты больше нуля' });
          }
          if (amount >= orderTotalAmount) {
            return res.status(400).json({
              error: 'При полной оплате используйте статус «Заказ оплачен»',
            });
          }
          updateData.paymentStatus = 'PARTIAL';
        }
      }
    }

    if (designChatUrl !== undefined && designChatType !== undefined) {
      const rawUrl = String(designChatUrl ?? '').trim();
      const rawType = String(designChatType ?? '').trim().toUpperCase();
      if (!rawUrl) {
        updateData.designChatUrl = null;
        updateData.designChatType = null;
      } else if (rawType !== 'MAX' && rawType !== 'TELEGRAM') {
        return res.status(400).json({ error: 'designChatType должен быть MAX или TELEGRAM' });
      } else {
        updateData.designChatUrl = rawUrl;
        updateData.designChatType = rawType;
      }
    }

    if (bodyOrderNumber !== undefined && bodyOrderNumber !== null) {
      const nextNum = String(bodyOrderNumber).trim();
      if (!nextNum) {
        return res.status(400).json({ error: 'Номер заказа не может быть пустым' });
      }
      if (nextNum !== existingOrder.orderNumber) {
        const taken = await prisma.order.findFirst({
          where: { orderNumber: nextNum, id: { not: id } },
          select: { id: true },
        });
        if (taken) {
          return res.status(409).json({
            error: 'Заказ с таким номером уже есть',
            details: nextNum,
          });
        }
        updateData.orderNumber = nextNum;
      }
    }

    // Обработка "Взять в работу"
    if (takeDesign === true) {
      updateData.designTakenAt = new Date();
      updateData.designTakenBy = req.userId;
    }
    
    // Обработка "Макет утвержден" - заказ остается на том же этапе
    if (designApproved === true) {
      // Можно добавить поле designApprovedAt в будущем, но сейчас просто обрабатываем запрос
      // Статус не меняем, заказ остается на этапе DESIGN_APPROVAL
    }
    
    // Обработка "Отправить на согласование"
    if (sendForApproval === true && existingOrder.status === 'DESIGN_APPROVAL') {
      updateData.designStage = 'ON_APPROVAL';
      updateData.designNeedsRevision = false;
      // Сохраняем комментарии, статус остается DESIGN_APPROVAL
      // Уведомление менеджеру о том, что макет отправлен на согласование
      await sendNotification(
        existingOrder.managerId,
        'Макет отправлен на согласование',
        `Макет для заказа ${existingOrder.orderNumber} отправлен клиенту ${existingOrder.client.name} на согласование`,
        'order',
        `/orders/${existingOrder.id}`
      );
    }

    const nextStatus =
      status !== undefined ? status : existingOrder.status;
    const nextDesignStage =
      designStage !== undefined
        ? designStage
        : existingOrder.designStage ?? 'IN_DEVELOPMENT';

    const enteredDesign = orderEnteredDesignDevelopment({
      prevStatus: existingOrder.status,
      prevDesignStage: existingOrder.designStage,
      nextStatus,
      nextDesignStage,
    });

    if (enteredDesign && existingOrder.manager.role !== ISOLATED_ROLE) {
      const actor = await prisma.user.findUnique({
        where: { id: req.userId! },
        select: { firstName: true, lastName: true },
      });
      const { title, message } = formatDesignInDevelopmentNotification({
        actorFirstName: actor?.firstName ?? existingOrder.creator.firstName,
        actorLastName: actor?.lastName ?? existingOrder.creator.lastName,
        orderNumber: existingOrder.orderNumber,
      });
      const technologistId = await getDesignTechnologistUserId();
      if (technologistId) {
        const techUser = await prisma.user.findUnique({
          where: { id: technologistId },
          select: { notificationSettings: true, isActive: true },
        });
        const techSettings = parseNotificationSettings(
          techUser?.notificationSettings
        );
        if (
          techUser?.isActive &&
          techSettings.enabled !== false &&
          techSettings.order.statusChanged !== false
        ) {
          await sendNotification(
            technologistId,
            title,
            message,
            'order',
            `/orders/${existingOrder.id}`
          );
        }
      }
    }

    // Если заказ готов или доставлен
    if (status === 'ORDER_READY' && existingOrder.status !== 'ORDER_READY') {
      updateData.deliveredAt = null;
      const managerUser = await prisma.user.findUnique({
        where: { id: existingOrder.managerId },
        select: { notificationSettings: true, isActive: true },
      });
      const managerSettings = parseNotificationSettings(
        managerUser?.notificationSettings
      );
      if (
        managerUser?.isActive &&
        managerSettings.enabled !== false &&
        managerSettings.order.ready !== false
      ) {
        const brand =
          existingOrder.brand?.trim() ||
          existingOrder.client.company?.trim() ||
          existingOrder.client.name;
        const { title, message } = formatOrderReadyNotification({
          orderNumber: existingOrder.orderNumber,
          brand,
        });
        await sendNotification(
          existingOrder.managerId,
          title,
          message,
          'order',
          `/orders/${existingOrder.id}`
        );
      }
    } else if (status === 'ORDER_DELIVERED') {
      updateData.deliveredAt = new Date();
      await sendNotification(
        existingOrder.managerId,
        'Заказ доставлен',
        `Заказ ${existingOrder.orderNumber} доставлен клиенту`,
        'order',
        `/orders/${existingOrder.id}`
      );
    }
    if (designApproved === true) {
      updateData.designNeedsRevision = false;
      if (existingOrder.status === 'DESIGN_APPROVAL' && status === undefined) {
        updateData.status = 'AWAITING_MATERIALS';
      }
    }

    if (Array.isArray(itemsPayload)) {
      if (itemsPayload.length === 0) {
        return res.status(400).json({ error: 'Нужна хотя бы одна позиция заказа' });
      }

      let syncedTotal: number;
      try {
        syncedTotal = await prisma.$transaction(async (tx) => {
          const existingRows = await tx.orderItem.findMany({
            where: { orderId: id },
            select: { id: true },
          });
          const existingIds = new Set(existingRows.map((r) => r.id));

          for (const raw of itemsPayload) {
            const rid = raw?.id ? String(raw.id) : '';
            if (rid && !existingIds.has(rid)) {
              throw new Error('BAD_ITEM_ID');
            }
          }

          const incomingIds = new Set(
            itemsPayload.filter((i: any) => i?.id).map((i: any) => String(i.id)),
          );
          const toRemove = [...existingIds].filter((eid) => !incomingIds.has(eid));
          if (toRemove.length > 0) {
            await tx.orderItem.deleteMany({
              where: { orderId: id, id: { in: toRemove } },
            });
          }

          for (const raw of itemsPayload) {
            const name = String(raw.name ?? '').trim() || 'Позиция';
            const quantity = Math.max(1, parseInt(String(raw.quantity ?? 1), 10) || 1);
            const price = parseFloat(String(raw.price ?? 0)) || 0;
            const material =
              raw.material !== undefined && raw.material !== null
                ? String(raw.material).trim() || null
                : null;
            let notesVal: string | null = null;
            if (raw.notes !== undefined && raw.notes !== null) {
              const n = String(raw.notes).trim();
              notesVal = n.length ? n : null;
            }

            const rowId = raw?.id ? String(raw.id) : '';

            if (rowId && existingIds.has(rowId)) {
              const itemUpdate: any = { name, quantity, price, material };
              if (raw.notes !== undefined) itemUpdate.notes = notesVal;
              await tx.orderItem.update({
                where: { id: rowId },
                data: itemUpdate,
              });
            } else {
              await tx.orderItem.create({
                data: {
                  orderId: id,
                  name,
                  quantity,
                  price,
                  material,
                  notes: notesVal,
                },
              });
            }
          }

          const allItems = await tx.orderItem.findMany({ where: { orderId: id } });
          return allItems.reduce((sum, it) => sum + Number(it.price), 0);
        });
      } catch (e: unknown) {
        if (e instanceof Error && e.message === 'BAD_ITEM_ID') {
          return res.status(400).json({ error: 'Указан неизвестный id позиции' });
        }
        console.error('Sync order items error:', e);
        return res.status(500).json({ error: 'Ошибка при сохранении позиций заказа' });
      }

      updateData.totalAmount = syncedTotal;
    }

    const order = await prisma.order.update({
      where: { id },
      data: updateData,
      include: {
        client: true,
        manager: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        creator: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        designTakenByUser: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
        items: true,
      },
    });

    if (!isIsolatedRole(req.userRole)) {
      broadcastOrderUpdate(order.id, order);
    }

    res.json(order);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return res.status(409).json({ error: 'Этот номер заказа уже занят' });
    }
    console.error('Update order error:', error);
    res.status(500).json({ error: 'Ошибка при обновлении заказа' });
  }
});

// Добавить позицию к заказу
router.post('/:id/items', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    if (await rejectIfOrderHidden(req, res, id)) return;
    const { name, quantity, price, notes } = req.body;

    if (!name || !quantity || !price) {
      return res.status(400).json({ error: 'Название, количество и цена обязательны' });
    }

    const parentOrder = await prisma.order.findUnique({
      where: { id },
      select: { id: true, managerId: true },
    });
    if (!parentOrder) {
      return res.status(404).json({ error: 'Заказ не найден' });
    }
    if (!canMutateOrder(req, parentOrder.managerId)) {
      return res.status(403).json({ error: 'Недостаточно прав доступа' });
    }

    const item = await prisma.orderItem.create({
      data: {
        orderId: id,
        name,
        quantity: parseInt(quantity),
        price: parseFloat(price),
        notes,
      },
    });

    // Пересчет общей суммы заказа - price уже содержит итоговую стоимость позиции
    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: true },
    });

    if (order) {
      const totalAmount = order.items.reduce(
        (sum, item) => sum + Number(item.price),
        0
      );

      await prisma.order.update({
        where: { id },
        data: { totalAmount },
      });
    }

    res.status(201).json(item);
  } catch (error) {
    console.error('Add item error:', error);
    res.status(500).json({ error: 'Ошибка при добавлении позиции' });
  }
});

// Обновить позицию заказа
router.put('/:orderId/items/:itemId', authenticate, async (req: AuthRequest, res) => {
  try {
    const { orderId, itemId } = req.params;
    if (await rejectIfOrderHidden(req, res, orderId)) return;
    const updateData = req.body;

    console.log('Update item request:', { orderId, itemId, updateData });

    // Проверяем, что позиция принадлежит заказу
    const existingItem = await prisma.orderItem.findUnique({
      where: { id: itemId },
      include: { order: true },
    });

    if (!existingItem) {
      return res.status(404).json({ error: 'Позиция заказа не найдена' });
    }

    if (existingItem.orderId !== orderId) {
      return res.status(400).json({ error: 'Позиция не принадлежит указанному заказу' });
    }

    if (!canMutateOrder(req, existingItem.order.managerId)) {
      return res.status(403).json({ error: 'Недостаточно прав доступа' });
    }

    // Преобразуем дату, если она есть
    if (updateData.desiredDeadline) {
      updateData.desiredDeadline = new Date(updateData.desiredDeadline);
    } else if (updateData.desiredDeadline === null || updateData.desiredDeadline === '') {
      updateData.desiredDeadline = null;
    }

    if (updateData.productionStartDate) {
      updateData.productionStartDate = new Date(updateData.productionStartDate);
    } else if (updateData.productionStartDate === null || updateData.productionStartDate === '') {
      updateData.productionStartDate = null;
    }

    if (updateData.productionEndDate) {
      updateData.productionEndDate = new Date(updateData.productionEndDate);
    } else if (updateData.productionEndDate === null || updateData.productionEndDate === '') {
      updateData.productionEndDate = null;
    }

    // Удаляем undefined значения и пустые строки для опциональных полей
    const cleanedData: any = {};
    Object.keys(updateData).forEach(key => {
      const value = updateData[key];
      // Пропускаем undefined, но сохраняем null, false, 0, и пустые строки для некоторых полей
      if (value !== undefined) {
        // Для boolean полей, если значение null, оставляем null (для опциональных полей)
        if (key === 'singleSidedPrint' || key === 'doubleSidedPrint') {
          // Boolean поля могут быть true, false или null
          cleanedData[key] = value === null ? null : Boolean(value);
        }
        // Для строковых полей, которые могут быть null, преобразуем пустые строки в null
        else if (typeof value === 'string' && value === '' && 
            ['material', 'baseColor', 'printColor', 'cutting', 'centerFold', 'freeEdge', 
             'postProcessing', 'coating', 'density', 'bagColor', 'sliderColor', 
             'baseColorCustom', 'printColorCustom', 'productionComments',
             'foiling', 'handles', 'productBase', 'stickerShape', 'lamination'].includes(key)) {
          cleanedData[key] = null;
        } else {
          cleanedData[key] = value;
        }
      }
    });

    console.log('Cleaned update data:', cleanedData);

    const item = await prisma.orderItem.update({
      where: { id: itemId },
      data: cleanedData,
    });

    await recalcOrderTotalAmount(orderId);

    res.json(item);
  } catch (error: any) {
    console.error('Update item error:', error);
    console.error('Error details:', {
      message: error?.message,
      code: error?.code,
      meta: error?.meta,
      stack: error?.stack,
    });
    res.status(500).json({ 
      error: 'Ошибка при обновлении позиции',
      details: error?.message || 'Неизвестная ошибка',
    });
  }
});

const formatOrderDateRu = (date: Date) =>
  date.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

const isSameCalendarDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** Перенос даты оформления (createdAt) на сегодня — для учёта и статистики за текущий месяц */
router.post('/:id/move-to-current-month', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    if (await rejectIfOrderHidden(req, res, id)) return;

    const existingOrder = await prisma.order.findUnique({
      where: { id },
      select: {
        id: true,
        orderNumber: true,
        managerId: true,
        createdAt: true,
      },
    });

    if (!existingOrder) {
      return res.status(404).json({ error: 'Заказ не найден' });
    }

    if (!canMutateOrder(req, existingOrder.managerId)) {
      return res.status(403).json({ error: 'Недостаточно прав' });
    }

    const previousCreatedAt = new Date(existingOrder.createdAt);
    const newCreatedAt = new Date();

    if (isSameCalendarDay(previousCreatedAt, newCreatedAt)) {
      return res.status(400).json({
        error: 'Дата заказа уже совпадает с сегодняшней',
      });
    }

    const actor = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: { firstName: true, lastName: true },
    });
    const actorName = actor
      ? `${actor.firstName} ${actor.lastName}`.trim()
      : 'Пользователь';

    const historyContent =
      `[Учёт] Дата оформления перенесена в текущий месяц: ${formatOrderDateRu(previousCreatedAt)} → ${formatOrderDateRu(newCreatedAt)}. ` +
      `Выполнил: ${actorName}`;

    const order = await prisma.$transaction(async (tx) => {
      const updated = await tx.order.update({
        where: { id },
        data: { createdAt: newCreatedAt },
        include: {
          client: {
            select: { id: true, name: true, phone: true, company: true },
          },
          manager: {
            select: { id: true, firstName: true, lastName: true },
          },
          items: true,
        },
      });

      await tx.comment.create({
        data: {
          content: historyContent,
          userId: req.userId!,
          orderId: id,
        },
      });

      return updated;
    });

    if (!isIsolatedRole(req.userRole)) {
      broadcastOrderUpdate(order.id, order);
    }

    res.json({
      order,
      previousCreatedAt: previousCreatedAt.toISOString(),
      newCreatedAt: newCreatedAt.toISOString(),
    });
  } catch (error) {
    console.error('Move order to current month error:', error);
    res.status(500).json({ error: 'Ошибка при переносе даты заказа' });
  }
});

// Добавить комментарий к заказу
router.post('/:id/comments', authenticate, async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;
    if (await rejectIfOrderHidden(req, res, id)) return;
    const { content } = req.body;

    if (!content) {
      return res.status(400).json({ error: 'Содержимое комментария обязательно' });
    }

    const comment = await prisma.comment.create({
      data: {
        content,
        userId: req.userId!,
        orderId: id,
      },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    res.status(201).json(comment);
  } catch (error) {
    console.error('Create comment error:', error);
    res.status(500).json({ error: 'Ошибка при создании комментария' });
  }
});

// Удалить заказ (только администратор)
router.delete('/:id', authenticate, requireRole('ADMIN'), async (req: AuthRequest, res) => {
  try {
    const { id } = req.params;

    const existingOrder = await prisma.order.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!existingOrder) {
      return res.status(404).json({ error: 'Заказ не найден' });
    }

    await prisma.order.delete({
      where: { id },
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Delete order error:', error);
    res.status(500).json({ error: 'Ошибка при удалении заказа' });
  }
});

export default router;

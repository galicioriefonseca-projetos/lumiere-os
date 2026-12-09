// Padrões do CRM sem dependências do Firebase: usados pelo app e pelo seed da demonstração no servidor.
import type { CrmCampaign, CrmQuickReply, CrmSettings } from '../types/index.js';

export const DEFAULT_CRM_SETTINGS: CrmSettings = {
  funnelRules: {
    awaitingReplyAlertHours: 24,
    inServiceStalledDays: 2,
    autoLostDays: 14,
    aiHandoffTimeoutMinutes: 15,
    reopenWindowDays: 7,
    autoEstimateWithAi: true,
    autoLinkClientByPhone: true,
  },
  teamRules: {
    requireSignature: true,
    privateConversations: false,
    autoAssignOnReply: true,
  },
  aiConfig: {
    enabled: true,
    agentName: 'Lumi',
    tone: 'sofisticado',
    greetingMessage:
      'Olá! ✨ Seja bem-vinda ao nosso atendimento. Como posso ajudar a cuidar do seu momento hoje?',
    qualificationInstructions:
      'Apresentar valores conforme nosso catálogo real, sugerir horários disponíveis e encaminhar para uma consultora quando houver dúvidas técnicas ou pedidos de avaliação personalizada.',
    handoffOnPriceObjection: true,
    handoffOnHumanRequest: true,
    workingHoursOnly: false,
    autoScheduleViaWhatsapp: false,
    includeOptOutFooter: true,
    optOutPhrase: 'Caso prefira não receber avisos automáticos, responda "Parar de receber".',
  },
  updatedAt: 0,
};

export const DEFAULT_CRM_CAMPAIGNS: Array<Omit<CrmCampaign, 'createdAt' | 'updatedAt'>> = [
  {
    id: 'confirmation',
    type: 'confirmation',
    title: 'Confirmação de Horário',
    description: 'Reduz faltas confirmando atendimentos agendados com link direto 1-clique.',
    enabled: true,
    messageTemplate:
      'Olá {cliente}! ✨ Passando para confirmar seu horário de {servico} no {salao} em {data} às {hora}. Podemos confirmar sua presença?',
    sendWindowStart: '09:00',
    sendWindowEnd: '19:00',
    dailyLimit: 80,
    config: {
      daysBefore: 1,
      allowReschedule: true,
      allowCancel: true,
      customTemplateEnabled: true,
    },
    metrics: {
      sentCount: 0,
      deliveredCount: 0,
      repliedCount: 0,
      convertedBookings: 0,
      recoveredRevenue: 0,
      csatSum: 0,
      csatCount: 0,
    },
  },
  {
    id: 'birthday',
    type: 'birthday',
    title: 'Aniversariantes do Mês',
    description: 'Celebre o aniversário da cliente com um mimo exclusivo e convite para reserva.',
    enabled: false,
    messageTemplate:
      'Feliz aniversário, {cliente}! ✨ Toda a equipe do {salao} deseja um ciclo iluminado. Preparamos um mimo especial para você celebrar conosco esta semana!',
    sendWindowStart: '09:00',
    sendWindowEnd: '18:00',
    dailyLimit: 50,
    config: {
      birthdayTiming: 'on_day',
      birthdayDaysBefore: 3,
      activeRecentMonths: 12,
    },
    metrics: {
      sentCount: 0,
      deliveredCount: 0,
      repliedCount: 0,
      convertedBookings: 0,
      recoveredRevenue: 0,
      csatSum: 0,
      csatCount: 0,
    },
  },
  {
    id: 'service_return',
    type: 'service_return',
    title: 'Retorno de Manutenção',
    description: 'Lembra clientes no prazo ideal de manutenção de cor, corte, unhas ou estética.',
    enabled: false,
    messageTemplate:
      'Oi {cliente}! Tudo bem? Já está na hora ideal de renovar {servico} aqui no {salao}. Quer que eu veja os melhores horários desta semana para você?',
    sendWindowStart: '10:00',
    sendWindowEnd: '18:30',
    dailyLimit: 60,
    config: {
      defaultReturnDays: 45,
      blockBookedNextDays: 90,
    },
    metrics: {
      sentCount: 0,
      deliveredCount: 0,
      repliedCount: 0,
      convertedBookings: 0,
      recoveredRevenue: 0,
      csatSum: 0,
      csatCount: 0,
    },
  },
  {
    id: 'inactive_clients',
    type: 'inactive_clients',
    title: 'Reativação de Inativos',
    description: 'Resgata clientes sem visitas há meses com abordagem elegante e sem spam.',
    enabled: false,
    messageTemplate:
      'Olá {cliente}, sentimos sua falta por aqui no {salao}! ✨ Temos novidades especiais em {servico} e horários reservados esta semana. Vamos agendar seu retorno?',
    sendWindowStart: '10:00',
    sendWindowEnd: '18:00',
    dailyLimit: 50,
    config: {
      inactiveMonths: 3,
      blockBookedNextDays: 90,
    },
    metrics: {
      sentCount: 0,
      deliveredCount: 0,
      repliedCount: 0,
      convertedBookings: 0,
      recoveredRevenue: 0,
      csatSum: 0,
      csatCount: 0,
    },
  },
  {
    id: 'post_service_csat',
    type: 'post_service_csat',
    title: 'Pós-atendimento (CSAT)',
    description: 'Avalia a experiência de 1 a 5 estrelas logo após o atendimento e coleta feedback.',
    enabled: false,
    messageTemplate:
      'Oi {cliente}! Esperamos que tenha amado seu atendimento de {servico} no {salao}. De 1 a 5, qual nota você dá para a sua experiência hoje?',
    sendWindowStart: '09:30',
    sendWindowEnd: '20:00',
    dailyLimit: 80,
    config: {
      daysBefore: 1,
    },
    metrics: {
      sentCount: 0,
      deliveredCount: 0,
      repliedCount: 0,
      convertedBookings: 0,
      recoveredRevenue: 0,
      csatSum: 0,
      csatCount: 0,
    },
  },
  {
    id: 'promotion',
    type: 'promotion',
    title: 'Promoções & Oportunidades',
    description: 'Destaque serviços estratégicos ou horários ociosos da semana com ofertas exclusivas.',
    enabled: false,
    messageTemplate:
      'Olá {cliente}! ✨ Esta semana no {salao} preparamos uma condição especial em {servico}. Quer garantir um dos últimos horários disponíveis?',
    sendWindowStart: '10:00',
    sendWindowEnd: '19:00',
    dailyLimit: 60,
    config: {
      promoServiceName: '',
      promoDiscountLabel: '',
      blockBookedNextDays: 7,
      customTemplateEnabled: true,
    },
    metrics: {
      sentCount: 0,
      deliveredCount: 0,
      repliedCount: 0,
      convertedBookings: 0,
      recoveredRevenue: 0,
      csatSum: 0,
      csatCount: 0,
    },
  },
];

export const DEFAULT_QUICK_REPLIES: Array<Omit<CrmQuickReply, 'id' | 'createdAt' | 'updatedAt'>> = [
  {
    shortcut: 'boasvindas',
    title: 'Boas-vindas Atelier',
    body: 'Olá! ✨ Seja muito bem-vinda! Para agilizar seu atendimento, qual procedimento e período do dia você prefere?',
    scope: 'salon',
    usageCount: 0,
  },
  {
    shortcut: 'endereco',
    title: 'Endereço e Estacionamento',
    body: 'Estamos esperando por você com todo conforto! Caso precise da localização exata ou indicação de estacionamento próximo, me avise que envio agora.',
    scope: 'salon',
    usageCount: 0,
  },
  {
    shortcut: 'pix',
    title: 'Sinal / Reserva via PIX',
    body: 'Para garantir a reserva exclusiva da sua cadeira, confirmamos com um sinal via PIX. Assim que concluir, me envie o comprovante por aqui para validarmos!',
    scope: 'salon',
    usageCount: 0,
  },
  {
    shortcut: 'reagendar',
    title: 'Opções de Reagendamento',
    body: 'Sem problemas! Vamos ajustar seu horário com carinho. Qual dia da semana e turno (manhã ou tarde) ficam melhores para você?',
    scope: 'salon',
    usageCount: 0,
  },
];

/** Serviço que a agência oferece na Área do Cliente (salons/{agencyId}/portalServices). */
export interface PortalService {
  id: string;
  name: string;
  category: string;
  description: string;
  deliverables: string[];
  estimatedDelivery: string;
  active: boolean;
  order?: number;
}

/** Ponto de partida editável, com os serviços da GF. Sem preços e sem promessas de resultado. */
export const SUGGESTED_PORTAL_SERVICES: Array<Omit<PortalService, 'id'>> = [
  {
    name: 'Gestão mensal do Perfil da Empresa no Google',
    category: 'Google',
    description: 'Acompanhamento contínuo do seu perfil no Google, com postagens, respostas às avaliações e relatório mensal comparativo.',
    deliverables: ['Postagens no perfil', 'Respostas às avaliações', 'Atualização de fotos, serviços e horários', 'Relatório mensal na Área do Cliente'],
    estimatedDelivery: 'Recorrente (mensal)',
    active: true,
  },
  {
    name: 'Otimização do Perfil no Google em 30 dias',
    category: 'Google',
    description: 'Projeto único para deixar o perfil completo e bem estruturado, com o antes e depois registrado na Área do Cliente.',
    deliverables: ['Diagnóstico inicial', 'Categorias, serviços e descrição revisados', 'Fotos organizadas', 'Treinamento para responder avaliações'],
    estimatedDelivery: '30 dias',
    active: true,
  },
  {
    name: 'Plaquinha NFC de avaliações',
    category: 'Google',
    description: 'A cliente aproxima o celular da plaquinha e abre direto a tela de avaliação do seu perfil no Google.',
    deliverables: ['Plaquinha NFC configurada para o seu perfil', 'Orientação de uso para a equipe'],
    estimatedDelivery: 'Combinado na entrega',
    active: true,
  },
  {
    name: 'Gestão estratégica de Instagram',
    category: 'Instagram',
    description: 'Planejamento e acompanhamento do Instagram da empresa, alinhado ao que o seu cliente procura.',
    deliverables: ['Planejamento de conteúdo', 'Orientação de identidade visual', 'Acompanhamento dos resultados'],
    estimatedDelivery: 'Recorrente (mensal)',
    active: true,
  },
  {
    name: 'Site ou landing page',
    category: 'Site',
    description: 'Página feita para apresentar a sua empresa e levar o visitante a falar com você no WhatsApp.',
    deliverables: ['Textos e estrutura da página', 'Versão para celular', 'Botão de WhatsApp'],
    estimatedDelivery: 'Combinado na proposta',
    active: true,
  },
  {
    name: 'WhatsApp Business: configuração e treinamento',
    category: 'WhatsApp',
    description: 'Organização do WhatsApp Business da empresa para atender melhor e não perder contatos.',
    deliverables: ['Perfil comercial completo', 'Mensagens rápidas e etiquetas', 'Treinamento da equipe'],
    estimatedDelivery: 'Combinado na proposta',
    active: true,
  },
  {
    name: 'LumièreOS: sistema de gestão',
    category: 'Gestão',
    description: 'Sistema para organizar agenda, equipe, metas e indicadores do seu negócio.',
    deliverables: ['Configuração inicial', 'Treinamento da equipe', 'Acompanhamento'],
    estimatedDelivery: 'Combinado na proposta',
    active: true,
  },
];

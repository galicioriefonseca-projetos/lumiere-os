import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import { getLocalDateString } from './utils';
import { DEFAULT_CRM_CAMPAIGNS, DEFAULT_CRM_SETTINGS, DEFAULT_QUICK_REPLIES } from '@/services/crmService';
import type {
  CrmAttendant,
  CrmConversation,
  CrmMessage,
  CrmOpportunity,
  ServicePackage,
  SalonResource,
} from '@/types';

export const DEMO_SALON_ID = 'tutorial_lumiere_studio';
export const DEMO_SEED_VERSION = 5;

export function isDemoEmailAddress(email?: string | null): boolean {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized === 'demo@lumiereos.com.br' ||
    normalized === 'demo@example.com' ||
    normalized === 'leandropfonseca20@gmail.com' ||
    /^demo\.[a-z0-9]+@demo\.lumiereos\.com\.br$/i.test(normalized)
  );
}

function shiftLocalDate(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return getLocalDateString(d);
}

function getPreviousMonthYm(currentYm: string): string {
  const [yStr, mStr] = currentYm.split('-');
  const year = Number(yStr) || new Date().getFullYear();
  const month = Number(mStr) || new Date().getMonth() + 1;
  const prev = new Date(year, month - 2, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
}

async function safeCommit(batch: WriteBatch, label: string): Promise<void> {
  try {
    await batch.commit();
  } catch (err) {
    console.warn(`[ensureTutorialSalon] Aviso ao gravar ${label}:`, err);
  }
}

export async function ensureTutorialSalon(
  uid: string,
  userEmail?: string | null,
  userName?: string | null,
  options?: { forceReset?: boolean }
): Promise<{ success: boolean; message: string; seeded?: boolean }> {
  try {
    const salonId = DEMO_SALON_ID;
    const now = Date.now();
    const effectiveEmail = (userEmail || 'demo@lumiereos.com.br').trim().toLowerCase();
    const effectiveName = (userName || 'Apresentação LumièreOS').trim();
    const todayStr = getLocalDateString();
    const currentMonthStr = todayStr.substring(0, 7);
    const prevMonthStr = getPreviousMonthYm(currentMonthStr);
    const forceReset = Boolean(options?.forceReset);

    // 1. Vincular perfil users/{uid} à conta demonstração
    const userRef = doc(db, 'users', uid);
    const userPayload = {
      id: uid,
      email: effectiveEmail,
      fullName: effectiveName,
      role: 'owner',
      salonId,
      isActive: true,
      status: 'active',
      isDemoUser: true,
      updatedAt: now,
    };

    try {
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        await setDoc(userRef, { ...userPayload, createdAt: now });
      } else {
        await updateDoc(userRef, userPayload);
      }
    } catch {
      try {
        await setDoc(userRef, { ...userPayload, createdAt: now }, { merge: true });
      } catch (fallbackErr) {
        console.warn('[ensureTutorialSalon] Aviso ao gravar usuário demo:', fallbackErr);
      }
    }

    // 2. Garantir documento do salão demonstração
    const salonRef = doc(db, 'salons', salonId);
    let existingSeedVersion = 0;
    try {
      const salonSnap = await getDoc(salonRef);
      if (salonSnap.exists()) {
        existingSeedVersion = Number(salonSnap.data()?.demoSeedVersion || 0);
      }
    } catch {
      existingSeedVersion = 0;
    }

    const salonBasePayload = {
      id: salonId,
      name: 'Lumiere Beauty Studio — Demo',
      businessName: 'Lumiere Beauty Studio — Demo',
      slug: 'lumiere-beauty-studio-demo',
      city: 'Fernandópolis',
      state: 'SP',
      phone: '17999999999',
      businessType: 'salon',
      segment: 'beauty',
      managementMode: 'business',
      plan: 'performance',
      subscriptionStatus: 'active',
      activationStatus: 'active',
      paymentStatus: 'paid',
      isActive: true,
      isDemo: true,
      isTutorial: true,
      bookingEnabled: true,
      bookingMessage: 'Bem-vinda ao Lumiere Beauty Studio! Escolha seu serviço e horário preferido.',
      onboardingCompleted: true,
      ownerId: uid,
      ownerEmail: effectiveEmail,
      ownerName: effectiveName,
      professionalsLimit: 30,
      professionalLimit: 30,
      maxProfessionals: 30,
      monthlyGoal: 90000,
      demoSeedVersion: DEMO_SEED_VERSION,
      workingHours: {
        sun: { open: false, start: '09:00', end: '13:00' },
        mon: { open: true, start: '09:00', end: '19:00', breakStart: '12:00', breakEnd: '13:00' },
        tue: { open: true, start: '09:00', end: '19:00', breakStart: '12:00', breakEnd: '13:00' },
        wed: { open: true, start: '09:00', end: '19:00', breakStart: '12:00', breakEnd: '13:00' },
        thu: { open: true, start: '09:00', end: '20:00', breakStart: '12:00', breakEnd: '13:00' },
        fri: { open: true, start: '09:00', end: '20:00', breakStart: '12:00', breakEnd: '13:00' },
        sat: { open: true, start: '08:30', end: '18:00' },
      },
      updatedAt: now,
    };

    try {
      await setDoc(salonRef, { ...salonBasePayload, createdAt: now }, { merge: true });
    } catch (sErr) {
      console.warn('[ensureTutorialSalon] Aviso ao gravar salão demo:', sErr);
    }

    // Se já estiver populado na versão atual e não for reinício forçado, apenas sincroniza vínculos do UID atual
    if (!forceReset && existingSeedVersion >= DEMO_SEED_VERSION) {
      const quickSyncBatch = writeBatch(db);
      quickSyncBatch.set(
        doc(db, `salons/${salonId}/professionals`, 'tutorial_maria'),
        { userId: uid, professionalId: uid, updatedAt: now },
        { merge: true }
      );
      quickSyncBatch.set(
        doc(db, `salons/${salonId}/professionalGoals`, 'tutorial_pgoal_current_user'),
        {
          id: 'tutorial_pgoal_current_user',
          professionalId: uid,
          professionalName: 'Maria Madalena',
          month: currentMonthStr,
          targetAmount: 14000,
          currentValue: 10850,
          updatedAt: now,
        },
        { merge: true }
      );
      quickSyncBatch.set(
        doc(db, `salons/${salonId}/gamification`, uid),
        {
          id: uid,
          professionalId: uid,
          professionalName: 'Maria Madalena',
          totalXP: 2450,
          monthlyXP: 680,
          level: 5,
          currentStreak: 9,
          bestStreak: 14,
          lastActiveDate: todayStr,
          badges: [
            {
              id: 'prod_ouro',
              name: 'Alta Performance',
              icon: 'trophy',
              description: 'Superou 80% da meta mensal antes do dia 20',
              earnedAt: now - 86400000 * 3,
              category: 'production',
            },
          ],
          updatedAt: now,
        },
        { merge: true }
      );
      await safeCommit(quickSyncBatch, 'QuickUIDSync');
      return { success: true, message: 'Conta demonstração já pronta.', seeded: false };
    }

    // 3. Categorias
    const categoriesBatch = writeBatch(db);
    const categoriesData = [
      'Cabelo',
      'Coloração',
      'Manicure e Nail Design',
      'Estética Facial',
      'Maquiagem',
      'Sobrancelhas',
      'Cílios',
      'Depilação',
      'Atendimento e Recepção',
      'Penteado e Noivas',
    ];
    for (const c of categoriesData) {
      const cSlug = c
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, '-');
      const cRef = doc(db, `salons/${salonId}/categories`, `cat_${cSlug}`);
      categoriesBatch.set(cRef, {
        id: `cat_${cSlug}`,
        name: c,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
    }
    await safeCommit(categoriesBatch, 'Categories');

    // 4. Equipe / Profissionais
    const profBatch = writeBatch(db);
    const professionalsData: Array<{
      id: string;
      userId?: string;
      professionalId?: string;
      name: string;
      email: string;
      phone: string;
      role: string;
      primaryFunction: string;
      additionalFunctions: string[];
      specialties: string[];
      commissionRate: number;
      headline?: string;
      bio?: string;
      instagram?: string;
      whatsapp?: string;
      linkedin?: string;
    }> = [
      {
        id: 'tutorial_maria',
        userId: uid,
        professionalId: uid,
        name: 'Maria Madalena',
        email: 'maria@demo.lumiereos.com',
        phone: '17998812201',
        whatsapp: '17998812201',
        role: 'professional',
        primaryFunction: 'Cabeleireira',
        additionalFunctions: ['Colorista', 'Penteadista'],
        specialties: ['Mechas & Loiros', 'Colorimetria', 'Visagismo', 'Penteados de Noiva'],
        commissionRate: 45,
        headline: 'Especialista em Loiros Iluminados & Visagismo há 9 anos',
        bio: 'Apaixonada por criar loiros saudáveis com transições suaves e luminosidade natural. Formada em visagismo aplicado ao corte e colorimetria avançada, busco entregar uma experiência de atelier acolhedora e personalizada em cada atendimento.',
        instagram: 'mariamadalena.hair',
      },
      {
        id: 'tutorial_ester',
        name: 'Ester Lima',
        email: 'ester@demo.lumiereos.com',
        phone: '17998812202',
        whatsapp: '17998812202',
        role: 'professional',
        primaryFunction: 'Manicure',
        additionalFunctions: ['Pedicure', 'Nail designer'],
        specialties: ['Blindagem em Gel', 'Nail Art Minimalista', 'Spa dos Pés'],
        commissionRate: 40,
        headline: 'Nail Designer & Especialista em Esmaltação em Gel Natural',
        bio: 'Focada em acabamento fino, biossegurança rigorosa e alongamentos de aspecto natural. Atua com técnicas de blindagem estrutural e curadoria de esmaltes importados para alta durabilidade.',
        instagram: 'esterlima.nails',
      },
      {
        id: 'tutorial_debora',
        name: 'Débora Azevedo',
        email: 'debora@demo.lumiereos.com',
        phone: '17998812203',
        whatsapp: '17998812203',
        role: 'manager',
        primaryFunction: 'Gerente',
        additionalFunctions: ['Recepcionista'],
        specialties: ['Gestão de Equipe', 'Experiência VIP', 'Padrão Lumière'],
        commissionRate: 15,
        headline: 'Gestora de Operações & Hospitalidade',
        bio: 'Responsável por conduzir os rituais diários de excelência do studio, acompanhamento de metas individuais e curadoria do atendimento desde a recepção até o pós-venda.',
        instagram: 'debora.azevedo.gestao',
        linkedin: 'linkedin.com/in/debora-azevedo-gestao',
      },
      {
        id: 'tutorial_rute',
        name: 'Rute Almeida',
        email: 'rute@demo.lumiereos.com',
        phone: '17998812204',
        whatsapp: '17998812204',
        role: 'receptionist',
        primaryFunction: 'Recepcionista',
        additionalFunctions: [],
        specialties: ['Concierge de Agenda', 'Atendimento WhatsApp', 'Fechamento de Comandas'],
        commissionRate: 0,
        headline: 'Concierge & Relacionamento com Clientes',
        bio: 'Cuida do acolhimento presencial, confirmações proativas via WhatsApp e organização fluida da agenda para garantir zero atrasos e alto índice de retorno.',
        instagram: 'rute.concierge',
      },
      {
        id: 'tutorial_sara',
        name: 'Sara Ribeiro',
        email: 'sara@demo.lumiereos.com',
        phone: '17998812205',
        whatsapp: '17998812205',
        role: 'attendant',
        primaryFunction: 'Atendente',
        additionalFunctions: ['Auxiliar de salão'],
        specialties: ['Terapia Capilar', 'Escovas & Lavatório', 'Suporte Técnico'],
        commissionRate: 5,
        headline: 'Assistente Técnica & Especialista em Rituais de Lavatório',
        bio: 'Responsável pela preparação capilar, cronogramas de reconstrução e suporte direto às coloristas durante mechas e diagnósticos.',
      },
      {
        id: 'tutorial_abigail',
        name: 'Abigail Prado',
        email: 'abigail@demo.lumiereos.com',
        phone: '17998812206',
        whatsapp: '17998812206',
        role: 'professional',
        primaryFunction: 'Maquiadora',
        additionalFunctions: ['Designer de sobrancelhas'],
        specialties: ['Maquiadora', 'Designer de sobrancelhas'],
        commissionRate: 40,
      },
      {
        id: 'tutorial_rebeca',
        name: 'Rebeca Martins',
        email: 'rebeca@demo.lumiereos.com',
        phone: '17998812207',
        whatsapp: '17998812207',
        role: 'professional',
        primaryFunction: 'Lash designer',
        additionalFunctions: ['Extensionista de cílios', 'Brow lamination'],
        specialties: ['Lash Lifting', 'Volume Brasileiro', 'Brow Lamination'],
        commissionRate: 40,
        headline: 'Lash Designer & Arquitetura do Olhar',
        bio: 'Especialista em mapeamento personalizado para realçar o formato dos olhos com leveza e saúde dos fios naturais. Certificada em técnicas de retenção avançada.',
        instagram: 'rebecamartins.lash',
      },
      {
        id: 'tutorial_raquel',
        name: 'Raquel Duarte',
        email: 'raquel@demo.lumiereos.com',
        phone: '17998812208',
        whatsapp: '17998812208',
        role: 'professional',
        primaryFunction: 'Esteticista',
        additionalFunctions: ['Depiladora'],
        specialties: ['Limpeza de Pele Diamante', 'Drenagem Facial', 'Skincare'],
        commissionRate: 40,
        headline: 'Esteticista Facial & Protocolos de Renovação Cutânea',
        bio: 'Desenvolve protocolos faciais sob medida combinando limpeza profunda indolor, ativos calmantes e massagem modeladora para peles luminosas.',
        instagram: 'raquelduarte.estetica',
      },
      {
        id: 'tutorial_ana',
        name: 'Ana Carolina',
        email: 'ana@demo.lumiereos.com',
        phone: '17998812209',
        whatsapp: '17998812209',
        role: 'professional',
        primaryFunction: 'Micropigmentadora',
        additionalFunctions: ['Designer de sobrancelhas'],
        specialties: ['Micropigmentadora', 'Designer de sobrancelhas'],
        commissionRate: 45,
      },
      {
        id: 'tutorial_noemi',
        name: 'Noemi Rocha',
        email: 'noemi@demo.lumiereos.com',
        phone: '17998812210',
        whatsapp: '17998812210',
        role: 'professional',
        primaryFunction: 'Cabeleireira',
        additionalFunctions: ['Especialista em loiro', 'Especialista em mechas'],
        specialties: ['Morena Iluminada', 'Mechas Signature', 'Correção de Cor'],
        commissionRate: 45,
        headline: 'Hair Stylist & Colorista em Morenas Iluminadas',
        bio: 'Referência em técnicas de contorno iluminado e correção de cor preservando a integridade da fibra capilar com diagnósticos em microcâmera.',
        instagram: 'noemirocha.studio',
      },
    ];

    for (const p of professionalsData) {
      const pRef = doc(db, `salons/${salonId}/professionals`, p.id);
      profBatch.set(pRef, {
        id: p.id,
        userId: p.userId || null,
        professionalId: p.professionalId || p.id,
        name: p.name,
        email: p.email,
        phone: p.phone,
        whatsapp: p.whatsapp || p.phone,
        role: p.role,
        primaryFunction: p.primaryFunction,
        professionalFunction: p.primaryFunction,
        professionalCategory: p.primaryFunction,
        category: p.primaryFunction,
        specialty: p.primaryFunction,
        specialties: p.specialties,
        additionalFunctions: p.additionalFunctions,
        headline: p.headline || '',
        bio: p.bio || '',
        instagram: p.instagram || '',
        linkedin: p.linkedin || '',
        isActive: true,
        status: 'active',
        source: 'tutorial_seed',
        commissionRate: p.commissionRate,
        createdAt: now,
        updatedAt: now,
      });
    }
    await safeCommit(profBatch, 'Professionals');

    // 5. Serviços, Produtos Home Care, Pacotes e Recursos
    const catalogBatch = writeBatch(db);
    const servicesData = [
      { id: 'tutorial_srv_corte', name: 'Corte Feminino Atelier', category: 'Cabelo', price: 150, costPrice: 18, durationMinutes: 60, type: 'service' as const },
      { id: 'tutorial_srv_escova', name: 'Escova Modelada Luxo', category: 'Cabelo', price: 95, costPrice: 12, durationMinutes: 45, type: 'service' as const },
      { id: 'tutorial_srv_mechas', name: 'Mechas Iluminadas Signature', category: 'Coloração', price: 540, costPrice: 110, durationMinutes: 180, type: 'service' as const },
      { id: 'tutorial_srv_manicure', name: 'Manicure & Cuticulagem', category: 'Manicure e Nail Design', price: 55, costPrice: 8, durationMinutes: 45, type: 'service' as const },
      { id: 'tutorial_srv_pedicure', name: 'Spa dos Pés + Pedicure', category: 'Manicure e Nail Design', price: 75, costPrice: 11, durationMinutes: 50, type: 'service' as const },
      { id: 'tutorial_srv_maquiagem', name: 'Maquiagem Social Glow', category: 'Maquiagem', price: 240, costPrice: 35, durationMinutes: 90, type: 'service' as const },
      { id: 'tutorial_srv_sobrancelha', name: 'Design de Sobrancelha + Henna', category: 'Sobrancelhas', price: 85, costPrice: 10, durationMinutes: 40, type: 'service' as const },
      { id: 'tutorial_srv_lash', name: 'Lash Lifting + Hidratação', category: 'Cílios', price: 165, costPrice: 24, durationMinutes: 75, type: 'service' as const },
      { id: 'tutorial_srv_pele', name: 'Limpeza de Pele Diamante', category: 'Estética Facial', price: 250, costPrice: 42, durationMinutes: 90, type: 'service' as const },
      { id: 'tutorial_srv_penteado', name: 'Penteado Social / Madrinha', category: 'Penteado e Noivas', price: 210, costPrice: 22, durationMinutes: 75, type: 'service' as const },
      { id: 'tutorial_prd_kit_homecare', name: 'Kit Home Care Nutrição Ouro', category: 'Cabelo', price: 189, costPrice: 82, durationMinutes: 15, type: 'product' as const },
      { id: 'tutorial_prd_oleo_reparador', name: 'Sérum Reparador Seda 60ml', category: 'Cabelo', price: 119, costPrice: 48, durationMinutes: 10, type: 'product' as const },
    ];

    for (const s of servicesData) {
      catalogBatch.set(doc(db, `salons/${salonId}/services`, s.id), {
        id: s.id,
        name: s.name,
        category: s.category,
        price: s.price,
        costPrice: s.costPrice,
        priceType: 'fixed',
        durationMinutes: s.durationMinutes,
        type: s.type,
        onlineBookingEnabled: s.type === 'service',
        isActive: true,
        source: 'tutorial_seed',
        createdAt: now,
        updatedAt: now,
      });
    }

    const packagesData: ServicePackage[] = [
      {
        id: 'tutorial_pkg_cronograma',
        salonId,
        name: 'Cronograma Capilar 4 Sessões',
        description: 'Tratamento intensivo mensal com 4 sessões de reconstrução + escova finalizadora.',
        includedServices: [
          { serviceId: 'tutorial_srv_escova', serviceName: 'Escova Modelada Luxo', sessions: 4 },
        ],
        price: 340,
        validityDays: 45,
        isActive: true,
        onlineBookingEnabled: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'tutorial_pkg_madrinha',
        salonId,
        name: 'Combo Evento & Madrinha',
        description: 'Maquiagem Social Glow + Penteado Social + Manicure express para eventos.',
        includedServices: [
          { serviceId: 'tutorial_srv_maquiagem', serviceName: 'Maquiagem Social Glow', sessions: 1 },
          { serviceId: 'tutorial_srv_penteado', serviceName: 'Penteado Social / Madrinha', sessions: 1 },
          { serviceId: 'tutorial_srv_manicure', serviceName: 'Manicure & Cuticulagem', sessions: 1 },
        ],
        price: 460,
        validityDays: 30,
        isActive: true,
        onlineBookingEnabled: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'tutorial_pkg_olhar',
        salonId,
        name: 'Combo Olhar Marcante',
        description: 'Design de Sobrancelha + Lash Lifting para realce natural do olhar.',
        includedServices: [
          { serviceId: 'tutorial_srv_sobrancelha', serviceName: 'Design de Sobrancelha + Henna', sessions: 1 },
          { serviceId: 'tutorial_srv_lash', serviceName: 'Lash Lifting + Hidratação', sessions: 1 },
        ],
        price: 225,
        validityDays: 30,
        isActive: true,
        onlineBookingEnabled: true,
        createdAt: now,
        updatedAt: now,
      },
    ];

    for (const pkg of packagesData) {
      catalogBatch.set(doc(db, `salons/${salonId}/packages`, pkg.id), pkg);
    }

    const resourcesData: SalonResource[] = [
      {
        id: 'tutorial_res_cabine_estetica',
        salonId,
        name: 'Cabine Estética Privativa 01',
        type: 'room',
        description: 'Sala climatizada com maca ergonômica para limpeza de pele e spa facial.',
        quantity: 1,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'tutorial_res_lavatorio_spa',
        salonId,
        name: 'Lavatório Spa Terapia Capilar',
        type: 'chair',
        description: 'Poltrona reclinável com cromoterapia para rituais capilares.',
        quantity: 2,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'tutorial_res_estacao_mechas',
        salonId,
        name: 'Estação Colorimetria VIP',
        type: 'chair',
        description: 'Bancada exclusiva com iluminação neutra 5000K para mechas e diagnóstico de cor.',
        quantity: 3,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'tutorial_res_led_lash',
        salonId,
        name: 'Luminária LED Cirúrgica Cílios',
        type: 'equipment',
        description: 'Equipamento de precisão para extensão de cílios e micropigmentação.',
        quantity: 2,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ];

    for (const resItem of resourcesData) {
      catalogBatch.set(doc(db, `salons/${salonId}/resources`, resItem.id), resItem);
    }
    await safeCommit(catalogBatch, 'CatalogPackagesResources');

    // 6. Clientes + Avisos Operacionais (ClientNotices)
    const cliBatch = writeBatch(db);
    const todayMd = todayStr.slice(5); // MM-DD para simular aniversariante do dia
    const clientsData = [
      {
        id: 'tutorial_cli_helena',
        name: 'Helena Vasconcelos',
        phone: '17991112201',
        email: 'helena@demo.com',
        notes: 'Prefere atendimento silencioso e café expresso sem açúcar.',
        tags: ['VIP', 'Frequente'],
        crmStage: 'scheduled' as const,
        source: 'indication' as const,
        birthDate: `1992-${todayMd}`,
        lifetimeValue: 3840,
        visitsCount: 14,
      },
      {
        id: 'tutorial_cli_priscila',
        name: 'Priscila Andrade',
        phone: '17991112202',
        email: 'priscila@demo.com',
        notes: 'Cliente VIP — costuma adquirir produtos home care após coloração.',
        tags: ['VIP', 'Home Care'],
        crmStage: 'active' as const,
        source: 'instagram' as const,
        birthDate: '1989-08-14',
        lifetimeValue: 5420,
        visitsCount: 19,
      },
      {
        id: 'tutorial_cli_lidia',
        name: 'Lídia Carvalho',
        phone: '17991112203',
        email: 'lidia@demo.com',
        notes: 'Prefere linha vegana e sem parabenos.',
        tags: ['Vegano', 'Cronograma'],
        crmStage: 'scheduled' as const,
        source: 'google' as const,
        birthDate: '1995-03-22',
        lifetimeValue: 1980,
        visitsCount: 8,
      },
      {
        id: 'tutorial_cli_miria',
        name: 'Miriã Souza',
        phone: '17991112204',
        email: 'miria@demo.com',
        notes: 'Atendimento aos sábados pela manhã.',
        tags: ['Frequente'],
        crmStage: 'follow_up' as const,
        source: 'whatsapp' as const,
        birthDate: '1991-11-09',
        lifetimeValue: 2310,
        visitsCount: 10,
      },
      {
        id: 'tutorial_cli_hadassa',
        name: 'Hadassa Nogueira',
        phone: '17991112205',
        email: 'hadassa@demo.com',
        notes: 'Sensibilidade a amônia; utilizar somente tonalizante sem amônia.',
        tags: ['Alergia', 'Cuidados Especiais'],
        crmStage: 'scheduled' as const,
        source: 'indication' as const,
        birthDate: '1994-06-18',
        lifetimeValue: 2670,
        visitsCount: 9,
      },
      {
        id: 'tutorial_cli_talita',
        name: 'Talita Mendes',
        phone: '17991112206',
        email: 'talita@demo.com',
        notes: 'Interessada em pacote de estética facial.',
        tags: ['Estética'],
        crmStage: 'in_service' as const,
        source: 'instagram' as const,
        birthDate: '1996-01-27',
        lifetimeValue: 1450,
        visitsCount: 5,
      },
      {
        id: 'tutorial_cli_betania',
        name: 'Betânia Costa',
        phone: '17991112207',
        email: 'betania@demo.com',
        notes: 'Retorna quinzenalmente para manicure e sobrancelha.',
        tags: ['Recorrente'],
        crmStage: 'active' as const,
        source: 'whatsapp' as const,
        birthDate: '1987-09-05',
        lifetimeValue: 3190,
        visitsCount: 16,
      },
      {
        id: 'tutorial_cli_isabel',
        name: 'Isabel Ferreira',
        phone: '17991112208',
        email: 'isabel@demo.com',
        notes: 'Noiva de novembro — avaliação de penteado e maquiagem.',
        tags: ['Noiva', 'VIP'],
        crmStage: 'future_return' as const,
        source: 'instagram' as const,
        birthDate: '1997-12-03',
        lifetimeValue: 4120,
        visitsCount: 11,
      },
      {
        id: 'tutorial_cli_camila',
        name: 'Camila Duarte',
        phone: '17991112209',
        email: 'camila.duarte@demo.com',
        notes: 'Última visita há 95 dias — ótima candidata à campanha de reativação.',
        tags: ['Inativa'],
        crmStage: 'inactive_lost' as const,
        source: 'google' as const,
        birthDate: '1990-04-11',
        lifetimeValue: 960,
        visitsCount: 3,
      },
      {
        id: 'tutorial_cli_beatriz',
        name: 'Beatriz Salles',
        phone: '17991112210',
        email: 'beatriz@demo.com',
        notes: 'Novo contato pelo Instagram solicitando orçamento de mechas.',
        tags: ['Lead Novo'],
        crmStage: 'new' as const,
        source: 'instagram' as const,
        birthDate: '1993-07-19',
        lifetimeValue: 480,
        visitsCount: 1,
      },
    ];

    for (let i = 0; i < clientsData.length; i++) {
      const cl = clientsData[i];
      cliBatch.set(doc(db, `salons/${salonId}/clients`, cl.id), {
        id: cl.id,
        name: cl.name,
        phone: cl.phone,
        email: cl.email,
        notes: cl.notes,
        tags: cl.tags,
        crmStage: cl.crmStage,
        source: cl.source,
        birthDate: cl.birthDate,
        lifetimeValue: cl.lifetimeValue,
        visitsCount: cl.visitsCount,
        lastVisitAt: cl.crmStage === 'inactive_lost' ? shiftLocalDate(-95) : shiftLocalDate(-(i * 3 + 1)),
        responsibleId: professionalsData[0].id,
        responsibleName: professionalsData[0].name,
        isActive: true,
        createdAt: now - 86400000 * 60,
        updatedAt: now,
      });
    }

    const noticesData = [
      {
        id: 'tutorial_notice_hadassa',
        title: 'Sensibilidade a Amônia — Hadassa',
        message: 'Utilizar exclusivamente tonalizante sem amônia (Fórmula 7.1 Vegana) e realizar teste de mecha antes de qualquer procedimento químico.',
        severity: 'critical',
        triggers: { onSchedule: true, onComanda: true },
        targetType: 'clients',
        clientIds: ['tutorial_cli_hadassa'],
        targetTags: [],
        isActive: true,
        createdBy: uid,
        createdByName: effectiveName,
        createdAt: now - 86400000 * 10,
        updatedAt: now,
      },
      {
        id: 'tutorial_notice_vip',
        title: 'Protocolo Clientes VIP',
        message: 'Oferecer bebida especial de boas-vindas e apresentar linha Home Care Ouro no momento do fechamento da comanda.',
        severity: 'info',
        triggers: { onSchedule: false, onComanda: true },
        targetType: 'tags',
        clientIds: [],
        targetTags: ['vip'],
        isActive: true,
        createdBy: uid,
        createdByName: effectiveName,
        createdAt: now - 86400000 * 15,
        updatedAt: now,
      },
    ];

    for (const notice of noticesData) {
      cliBatch.set(doc(db, `salons/${salonId}/clientNotices`, notice.id), notice);
    }
    await safeCommit(cliBatch, 'ClientsAndNotices');

    // 7. Agendamentos (Passado recente + Hoje + Próximos dias)
    const apptBatch = writeBatch(db);
    const appointmentsData = [
      // Hoje (6 atendimentos realistas distribuídos ao longo do dia)
      { id: 'tut_appt_today_1', date: todayStr, time: '09:00', status: 'completed', cli: clientsData[0], srv: servicesData[0], prof: professionalsData[0] },
      { id: 'tut_appt_today_2', date: todayStr, time: '10:30', status: 'completed', cli: clientsData[1], srv: servicesData[2], prof: professionalsData[0] },
      { id: 'tut_appt_today_3', date: todayStr, time: '13:30', status: 'in_service', cli: clientsData[2], srv: servicesData[3], prof: professionalsData[1] },
      { id: 'tut_appt_today_4', date: todayStr, time: '14:30', status: 'waiting', cli: clientsData[3], srv: servicesData[6], prof: professionalsData[5] },
      { id: 'tut_appt_today_5', date: todayStr, time: '16:00', status: 'confirmed', cli: clientsData[4], srv: servicesData[7], prof: professionalsData[6] },
      { id: 'tut_appt_today_6', date: todayStr, time: '17:30', status: 'scheduled', cli: clientsData[5], srv: servicesData[8], prof: professionalsData[7] },

      // Amanhã e Depois de Amanhã
      { id: 'tut_appt_fut_1', date: shiftLocalDate(1), time: '09:00', status: 'confirmed', cli: clientsData[6], srv: servicesData[0], prof: professionalsData[0] },
      { id: 'tut_appt_fut_2', date: shiftLocalDate(1), time: '11:00', status: 'scheduled', cli: clientsData[7], srv: servicesData[9], prof: professionalsData[0] },
      { id: 'tut_appt_fut_3', date: shiftLocalDate(1), time: '14:00', status: 'confirmed', cli: clientsData[0], srv: servicesData[4], prof: professionalsData[1] },
      { id: 'tut_appt_fut_4', date: shiftLocalDate(1), time: '16:00', status: 'scheduled', cli: clientsData[1], srv: servicesData[5], prof: professionalsData[5] },
      { id: 'tut_appt_fut_5', date: shiftLocalDate(2), time: '10:00', status: 'scheduled', cli: clientsData[2], srv: servicesData[1], prof: professionalsData[9] },
      { id: 'tut_appt_fut_6', date: shiftLocalDate(2), time: '15:00', status: 'scheduled', cli: clientsData[3], srv: servicesData[8], prof: professionalsData[7] },

      // Passado recente (para gráficos de 7 dias, mês, heatmap e comissões)
      { id: 'tut_appt_past_1', date: shiftLocalDate(-1), time: '09:30', status: 'completed', cli: clientsData[1], srv: servicesData[2], prof: professionalsData[0] },
      { id: 'tut_appt_past_2', date: shiftLocalDate(-1), time: '14:00', status: 'completed', cli: clientsData[6], srv: servicesData[3], prof: professionalsData[1] },
      { id: 'tut_appt_past_3', date: shiftLocalDate(-2), time: '10:00', status: 'completed', cli: clientsData[4], srv: servicesData[5], prof: professionalsData[5] },
      { id: 'tut_appt_past_4', date: shiftLocalDate(-2), time: '15:30', status: 'completed', cli: clientsData[7], srv: servicesData[8], prof: professionalsData[7] },
      { id: 'tut_appt_past_5', date: shiftLocalDate(-3), time: '11:00', status: 'completed', cli: clientsData[0], srv: servicesData[0], prof: professionalsData[0] },
      { id: 'tut_appt_past_6', date: shiftLocalDate(-4), time: '13:00', status: 'completed', cli: clientsData[2], srv: servicesData[7], prof: professionalsData[6] },
      { id: 'tut_appt_past_7', date: shiftLocalDate(-5), time: '16:30', status: 'canceled', cli: clientsData[8], srv: servicesData[1], prof: professionalsData[9] },
      { id: 'tut_appt_past_8', date: shiftLocalDate(-6), time: '10:00', status: 'completed', cli: clientsData[5], srv: servicesData[2], prof: professionalsData[9] },
      { id: 'tut_appt_past_9', date: shiftLocalDate(-8), time: '14:30', status: 'completed', cli: clientsData[3], srv: servicesData[6], prof: professionalsData[8] },
      { id: 'tut_appt_past_10', date: shiftLocalDate(-10), time: '09:00', status: 'completed', cli: clientsData[1], srv: servicesData[0], prof: professionalsData[0] },
      { id: 'tut_appt_past_11', date: shiftLocalDate(-12), time: '15:00', status: 'completed', cli: clientsData[6], srv: servicesData[4], prof: professionalsData[1] },
      { id: 'tut_appt_past_12', date: shiftLocalDate(-14), time: '11:30', status: 'completed', cli: clientsData[7], srv: servicesData[5], prof: professionalsData[5] },
    ];

    for (const a of appointmentsData) {
      apptBatch.set(doc(db, `salons/${salonId}/appointments`, a.id), {
        id: a.id,
        clientId: a.cli.id,
        clientName: a.cli.name,
        clientPhone: a.cli.phone,
        professionalId: a.prof.id,
        professionalName: a.prof.name,
        serviceId: a.srv.id,
        serviceName: a.srv.name,
        date: a.date,
        time: a.time,
        durationMinutes: a.srv.durationMinutes,
        status: a.status,
        confirmationStatus: a.status === 'confirmed' || a.status === 'completed' ? 'confirmed_by_client' : 'pending',
        price: a.srv.price,
        type: 'service',
        createdAt: now - 86400000 * 3,
        updatedAt: now,
      });
    }
    await safeCommit(apptBatch, 'Appointments');

    // 8. Comandas e Transações Financeiras (Mês Atual + Mês Anterior para DRE e Comparativo)
    const finBatch = writeBatch(db);
    const comandasData = [
      {
        id: 'tut_comanda_1',
        comandaNumber: 1041,
        clientId: clientsData[0].id,
        clientName: clientsData[0].name,
        status: 'completed',
        date: todayStr,
        time: '10:05',
        totalAmount: 269,
        servicesTotal: 150,
        productsTotal: 119,
        discount: 0,
        charges: 0,
        finalTotal: 269,
        paidAmount: 269,
        paymentMethod: 'pix',
        paymentSplits: [{ id: 'split_1', method: 'pix', amount: 269 }],
        cashRegisterName: 'Caixa Principal',
        items: [
          {
            type: 'service',
            id: 'tutorial_srv_corte',
            name: 'Corte Feminino Atelier',
            quantity: 1,
            unitPrice: 150,
            price: 150,
            professionalId: 'tutorial_maria',
            professionalName: 'Maria Madalena',
            appointmentId: 'tut_appt_today_1',
          },
          {
            type: 'product',
            id: 'tutorial_prd_oleo_reparador',
            name: 'Sérum Reparador Seda 60ml',
            quantity: 1,
            unitPrice: 119,
            price: 119,
            professionalId: 'tutorial_maria',
            professionalName: 'Maria Madalena',
          },
        ],
        closedAt: now - 7200000,
      },
      {
        id: 'tut_comanda_2',
        comandaNumber: 1042,
        clientId: clientsData[1].id,
        clientName: clientsData[1].name,
        status: 'completed',
        date: todayStr,
        time: '13:45',
        totalAmount: 729,
        servicesTotal: 540,
        productsTotal: 189,
        discount: 29,
        charges: 0,
        finalTotal: 700,
        paidAmount: 700,
        paymentMethod: 'credit_card',
        paymentSplits: [
          { id: 'split_2a', method: 'credit_card', amount: 500 },
          { id: 'split_2b', method: 'pix', amount: 200 },
        ],
        cashRegisterName: 'Caixa Principal',
        items: [
          {
            type: 'service',
            id: 'tutorial_srv_mechas',
            name: 'Mechas Iluminadas Signature',
            quantity: 1,
            unitPrice: 540,
            price: 540,
            professionalId: 'tutorial_maria',
            professionalName: 'Maria Madalena',
            appointmentId: 'tut_appt_today_2',
          },
          {
            type: 'product',
            id: 'tutorial_prd_kit_homecare',
            name: 'Kit Home Care Nutrição Ouro',
            quantity: 1,
            unitPrice: 189,
            price: 189,
            professionalId: 'tutorial_maria',
            professionalName: 'Maria Madalena',
          },
        ],
        closedAt: now - 1800000,
      },
      {
        id: 'tut_comanda_3',
        comandaNumber: 1043,
        clientId: clientsData[2].id,
        clientName: clientsData[2].name,
        status: 'in_service',
        date: todayStr,
        time: '13:30',
        totalAmount: 130,
        servicesTotal: 130,
        productsTotal: 0,
        discount: 0,
        charges: 0,
        finalTotal: 130,
        paidAmount: 0,
        cashRegisterName: 'Caixa Principal',
        items: [
          {
            type: 'service',
            id: 'tutorial_srv_manicure',
            name: 'Manicure & Cuticulagem',
            quantity: 1,
            unitPrice: 55,
            price: 55,
            professionalId: 'tutorial_ester',
            professionalName: 'Ester Lima',
            appointmentId: 'tut_appt_today_3',
          },
          {
            type: 'service',
            id: 'tutorial_srv_pedicure',
            name: 'Spa dos Pés + Pedicure',
            quantity: 1,
            unitPrice: 75,
            price: 75,
            professionalId: 'tutorial_ester',
            professionalName: 'Ester Lima',
          },
        ],
      },
      {
        id: 'tut_comanda_4',
        comandaNumber: 1039,
        clientId: clientsData[4].id,
        clientName: clientsData[4].name,
        status: 'completed',
        date: shiftLocalDate(-2),
        time: '12:00',
        totalAmount: 240,
        servicesTotal: 240,
        productsTotal: 0,
        discount: 0,
        charges: 0,
        finalTotal: 240,
        paidAmount: 240,
        paymentMethod: 'debit_card',
        paymentSplits: [{ id: 'split_4', method: 'debit_card', amount: 240 }],
        cashRegisterName: 'Caixa Principal',
        items: [
          {
            type: 'service',
            id: 'tutorial_srv_maquiagem',
            name: 'Maquiagem Social Glow',
            quantity: 1,
            unitPrice: 240,
            price: 240,
            professionalId: 'tutorial_abigail',
            professionalName: 'Abigail Prado',
            appointmentId: 'tut_appt_past_3',
          },
        ],
        closedAt: now - 86400000 * 2,
      },
    ];

    for (const cmd of comandasData) {
      finBatch.set(doc(db, `salons/${salonId}/comandas`, cmd.id), {
        ...cmd,
        openedByName: 'Rute Almeida',
        createdAt: cmd.closedAt || now,
        updatedAt: now,
      });
    }

    const financialTxs = [
      // Receitas do dia e mês atual
      { id: 'tut_fin_1', description: 'Comanda #1041 - Helena Vasconcelos', amount: 269, type: 'revenue', category: 'Serviços', date: todayStr, paymentMethod: 'pix', status: 'paid' },
      { id: 'tut_fin_2', description: 'Comanda #1042 - Priscila Andrade (Cartão)', amount: 500, type: 'revenue', category: 'Serviços', date: todayStr, paymentMethod: 'credit_card', status: 'paid' },
      { id: 'tut_fin_3', description: 'Comanda #1042 - Priscila Andrade (PIX)', amount: 200, type: 'revenue', category: 'Produtos', date: todayStr, paymentMethod: 'pix', status: 'paid' },
      { id: 'tut_fin_4', description: 'Mechas Iluminadas + Kit Home Care', amount: 729, type: 'revenue', category: 'Serviços', date: shiftLocalDate(-1), paymentMethod: 'credit_card', status: 'paid' },
      { id: 'tut_fin_5', description: 'Combo Evento & Madrinha - Isabel', amount: 460, type: 'revenue', category: 'Pacotes', date: shiftLocalDate(-2), paymentMethod: 'pix', status: 'paid' },
      { id: 'tut_fin_6', description: 'Maquiagem Social Glow - Hadassa', amount: 240, type: 'revenue', category: 'Serviços', date: shiftLocalDate(-2), paymentMethod: 'debit_card', status: 'paid' },
      { id: 'tut_fin_7', description: 'Limpeza de Pele Diamante - Isabel', amount: 250, type: 'revenue', category: 'Serviços', date: shiftLocalDate(-3), paymentMethod: 'pix', status: 'paid' },
      { id: 'tut_fin_8', description: 'Lash Lifting + Sobrancelha - Lídia', amount: 250, type: 'revenue', category: 'Serviços', date: shiftLocalDate(-4), paymentMethod: 'credit_card', status: 'paid' },
      { id: 'tut_fin_9', description: 'Mechas Signature - Talita', amount: 540, type: 'revenue', category: 'Serviços', date: shiftLocalDate(-6), paymentMethod: 'credit_card', status: 'paid' },
      { id: 'tut_fin_10', description: 'Cronograma Capilar 4 Sessões - Betânia', amount: 340, type: 'revenue', category: 'Pacotes', date: shiftLocalDate(-8), paymentMethod: 'pix', status: 'paid' },
      { id: 'tut_fin_11', description: 'Atendimentos Semana 1 — Studio Demo', amount: 9450, type: 'revenue', category: 'Serviços', date: `${currentMonthStr}-05`, paymentMethod: 'credit_card', status: 'paid' },
      { id: 'tut_fin_12', description: 'Clube de Assinatura Beauty Care', amount: 4200, type: 'revenue', category: 'Clube de Assinatura', date: `${currentMonthStr}-07`, paymentMethod: 'pix', status: 'paid' },
      // Despesas do mês atual
      { id: 'tut_fin_exp_1', description: 'Aluguel e Condomínio Atelier', amount: 4200, type: 'expense', category: 'Aluguel & Contas', date: `${currentMonthStr}-05`, paymentMethod: 'transfer', status: 'paid' },
      { id: 'tut_fin_exp_2', description: 'Reposição Colorimetria & Lavatório', amount: 1890, type: 'expense', category: 'Materiais e Produtos', date: shiftLocalDate(-5), paymentMethod: 'pix', status: 'paid' },
      { id: 'tut_fin_exp_3', description: 'Campanhas Instagram Ads', amount: 850, type: 'expense', category: 'Marketing', date: shiftLocalDate(-4), paymentMethod: 'credit_card', status: 'paid' },
      { id: 'tut_fin_exp_4', description: 'Adiantamento de Comissões — Quinzena', amount: 3450, type: 'expense', category: 'Comissões', date: shiftLocalDate(-3), paymentMethod: 'pix', status: 'paid' },
      // Histórico mês anterior (comparativo)
      { id: 'tut_fin_prev_1', description: 'Faturamento Serviços — Mês Anterior', amount: 38400, type: 'revenue', category: 'Serviços', date: `${prevMonthStr}-18`, paymentMethod: 'credit_card', status: 'paid' },
      { id: 'tut_fin_prev_2', description: 'Faturamento Produtos & Pacotes — Mês Anterior', amount: 7200, type: 'revenue', category: 'Produtos', date: `${prevMonthStr}-22`, paymentMethod: 'pix', status: 'paid' },
      { id: 'tut_fin_prev_3', description: 'Despesas Operacionais — Mês Anterior', amount: 14600, type: 'expense', category: 'Aluguel & Contas', date: `${prevMonthStr}-15`, paymentMethod: 'transfer', status: 'paid' },
    ];

    for (const tx of financialTxs) {
      finBatch.set(doc(db, `salons/${salonId}/financialTransactions`, tx.id), {
        ...tx,
        cashRegisterName: 'Caixa Principal',
        createdByName: effectiveName,
        createdAt: now,
        updatedAt: now,
      });
    }
    await safeCommit(finBatch, 'ComandasAndFinancials');

    // 9. Estoque e Fornecedores
    const invBatch = writeBatch(db);
    const suppliersData = [
      {
        id: 'tutorial_sup_1',
        salonId,
        tradeName: 'Lumière Distribuidora Pro',
        companyName: 'Lumière Cosméticos Profissionais Ltda',
        document: '12.345.678/0001-90',
        contactName: 'Marcelo Teixeira',
        phone: '(17) 3442-8800',
        mobile: '(17) 99711-8800',
        email: 'pedidos@lumieredistribuidora.demo',
        city: 'São José do Rio Preto',
        state: 'SP',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'tutorial_sup_2',
        salonId,
        tradeName: 'Bella Care Estética & Unhas',
        companyName: 'Bella Care Suprimentos Estéticos ME',
        document: '98.765.432/0001-10',
        contactName: 'Fernanda Campos',
        phone: '(11) 3120-4410',
        mobile: '(11) 99820-4410',
        email: 'comercial@bellacare.demo',
        city: 'São Paulo',
        state: 'SP',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ];
    for (const sup of suppliersData) {
      invBatch.set(doc(db, `salons/${salonId}/suppliers`, sup.id), sup);
    }

    const inventoryData = [
      { id: 'tutorial_prd_kit_homecare', name: 'Kit Home Care Nutrição Ouro', brand: 'Lumière Pro', sku: 'LUM-HC-001', category: 'Cabelo', stockLocation: 'resale', unit: 'un', quantity: 14, minQuantity: 5, idealQuantity: 20, costPrice: 82, sellingPrice: 189, supplier: 'Lumière Distribuidora Pro', supplierId: 'tutorial_sup_1' },
      { id: 'tutorial_prd_oleo_reparador', name: 'Sérum Reparador Seda 60ml', brand: 'Lumière Pro', sku: 'LUM-HC-002', category: 'Cabelo', stockLocation: 'resale', unit: 'un', quantity: 9, minQuantity: 4, idealQuantity: 15, costPrice: 48, sellingPrice: 119, supplier: 'Lumière Distribuidora Pro', supplierId: 'tutorial_sup_1' },
      { id: 'tutorial_inv_shampoo', name: 'Shampoo Lavatório 2.5L', brand: 'Lumière Pro', sku: 'LUM-INT-001', category: 'Cabelo', stockLocation: 'internal_use', unit: 'un', quantity: 2, minQuantity: 3, idealQuantity: 6, costPrice: 95, sellingPrice: 0, supplier: 'Lumière Distribuidora Pro', supplierId: 'tutorial_sup_1' },
      { id: 'tutorial_inv_po_descolorante', name: 'Pó Descolorante Dust-Free 500g', brand: 'Lumière Pro', sku: 'LUM-INT-002', category: 'Coloração', stockLocation: 'internal_use', unit: 'un', quantity: 1, minQuantity: 4, idealQuantity: 8, costPrice: 112, sellingPrice: 0, supplier: 'Lumière Distribuidora Pro', supplierId: 'tutorial_sup_1' },
      { id: 'tutorial_inv_ox20', name: 'Água Oxigenada 20 Vol 900ml', brand: 'Lumière Pro', sku: 'LUM-INT-003', category: 'Coloração', stockLocation: 'internal_use', unit: 'un', quantity: 8, minQuantity: 4, idealQuantity: 10, costPrice: 36, sellingPrice: 0, supplier: 'Lumière Distribuidora Pro', supplierId: 'tutorial_sup_1' },
      { id: 'tutorial_inv_gel_construtor', name: 'Gel Construtor Nude 25g', brand: 'Bella Care', sku: 'BEL-NAI-001', category: 'Manicure e Nail Design', stockLocation: 'internal_use', unit: 'un', quantity: 11, minQuantity: 4, idealQuantity: 12, costPrice: 54, sellingPrice: 0, supplier: 'Bella Care Estética & Unhas', supplierId: 'tutorial_sup_2' },
      { id: 'tutorial_inv_serum_facial', name: 'Sérum Vitamina C Concentrado', brand: 'Bella Care', sku: 'BEL-EST-001', category: 'Estética Facial', stockLocation: 'mixed', unit: 'un', quantity: 7, minQuantity: 3, idealQuantity: 10, costPrice: 68, sellingPrice: 145, supplier: 'Bella Care Estética & Unhas', supplierId: 'tutorial_sup_2' },
      { id: 'tutorial_inv_luvas', name: 'Luva Nitrílica Preta (Cx 100un)', brand: 'Bella Care', sku: 'BEL-DES-001', category: 'Atendimento e Recepção', stockLocation: 'warehouse', unit: 'cx', quantity: 12, minQuantity: 5, idealQuantity: 15, costPrice: 29, sellingPrice: 0, supplier: 'Bella Care Estética & Unhas', supplierId: 'tutorial_sup_2' },
    ];
    for (const inv of inventoryData) {
      invBatch.set(doc(db, `salons/${salonId}/inventory`, inv.id), {
        ...inv,
        salonId,
        createdAt: now,
        updatedAt: now,
      });
    }
    await safeCommit(invBatch, 'InventoryAndSuppliers');

    // 10. Metas Gerais, Metas Individuais, Checklists, Avaliações e Gamificação
    const goalsBatch = writeBatch(db);
    goalsBatch.set(doc(db, `salons/${salonId}/goals`, 'tutorial_goal_current'), {
      id: 'tutorial_goal_current',
      title: 'Meta Global de Faturamento',
      month: currentMonthStr,
      targetAmount: 90000,
      currentAmount: 56400,
      type: 'monthly_revenue',
      periodType: 'mensal',
      createdAt: now,
      updatedAt: now,
    });
    goalsBatch.set(doc(db, `salons/${salonId}/goals`, 'tutorial_goal_previous'), {
      id: 'tutorial_goal_previous',
      title: 'Meta Global — Mês Anterior',
      month: prevMonthStr,
      targetAmount: 82000,
      currentAmount: 79400,
      type: 'monthly_revenue',
      periodType: 'mensal',
      createdAt: now - 86400000 * 30,
      updatedAt: now,
    });

    // Meta específica vinculada ao UID do apresentador para visualização como Profissional
    goalsBatch.set(doc(db, `salons/${salonId}/professionalGoals`, 'tutorial_pgoal_current_user'), {
      id: 'tutorial_pgoal_current_user',
      professionalId: uid,
      professionalName: 'Maria Madalena',
      month: currentMonthStr,
      targetAmount: 14000,
      currentValue: 10850,
      createdAt: now,
      updatedAt: now,
    });

    const profGoalsTargets = [14000, 7500, 12000, 6500, 6000, 9500, 8800, 9200, 11000, 13500];
    const profGoalsAchieved = [10850, 5940, 9800, 5100, 4420, 7900, 7100, 6850, 8920, 11400];
    for (let i = 0; i < professionalsData.length; i++) {
      const p = professionalsData[i];
      goalsBatch.set(doc(db, `salons/${salonId}/professionalGoals`, `tutorial_pgoal_${p.id}`), {
        id: `tutorial_pgoal_${p.id}`,
        professionalId: p.id,
        professionalName: p.name,
        month: currentMonthStr,
        targetAmount: profGoalsTargets[i] || 8000,
        currentValue: profGoalsAchieved[i] || 5200,
        createdAt: now,
        updatedAt: now,
      });

      goalsBatch.set(doc(db, `salons/${salonId}/gamification`, p.id), {
        id: p.id,
        professionalId: p.id,
        professionalName: p.name,
        totalXP: 2450 - i * 140,
        monthlyXP: 680 - i * 35,
        level: Math.max(2, 5 - Math.floor(i / 3)),
        currentStreak: Math.max(2, 10 - i),
        bestStreak: 14 - Math.floor(i / 2),
        lastActiveDate: todayStr,
        badges:
          i < 3
            ? [
                {
                  id: 'prod_ouro',
                  name: 'Alta Performance',
                  icon: 'trophy',
                  description: 'Superou 80% da meta mensal antes do dia 20',
                  earnedAt: now - 86400000 * 3,
                  category: 'production',
                },
              ]
            : [],
        updatedAt: now,
      });
    }

    goalsBatch.set(doc(db, `salons/${salonId}/gamification`, uid), {
      id: uid,
      professionalId: uid,
      professionalName: 'Maria Madalena',
      totalXP: 2450,
      monthlyXP: 680,
      level: 5,
      currentStreak: 9,
      bestStreak: 14,
      lastActiveDate: todayStr,
      badges: [
        {
          id: 'prod_ouro',
          name: 'Alta Performance',
          icon: 'trophy',
          description: 'Superou 80% da meta mensal antes do dia 20',
          earnedAt: now - 86400000 * 3,
          category: 'production',
        },
      ],
      updatedAt: now,
    });

    const checklistCategories = [
      'Apresentação Pessoal',
      'Pontualidade e Organização',
      'Atendimento à Cliente',
      'Qualidade do Serviço',
      'Organização do Ambiente',
      'Colaboração com a Equipe',
      'Responsabilidades do Dia',
      'Desempenho Comercial',
    ];
    const checklistItems = checklistCategories.map((c, idx) => ({
      id: `tut_it_${idx}`,
      label: c,
      required: true,
      category: c,
      points: 5,
    }));

    goalsBatch.set(doc(db, `salons/${salonId}/checklists`, 'tutorial_checklist_operacional'), {
      id: 'tutorial_checklist_operacional',
      title: 'Avaliação Diária do Profissional — Operacional',
      type: 'professional_daily_evaluation',
      scoringMode: 'rating_1_5',
      items: checklistItems,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    await safeCommit(goalsBatch, 'GoalsGamificationChecklistTemplate');

    const runsBatch = writeBatch(db);
    for (let i = 0; i < professionalsData.length; i++) {
      const p = professionalsData[i];
      const isPresent = i < 9;
      let totalScore = 0;
      const categoryScores: Record<string, number> = {};
      if (isPresent) {
        for (const c of checklistCategories) {
          const score = i % 2 === 0 ? 5 : 4;
          categoryScores[c] = score;
          totalScore += score;
        }
      }

      runsBatch.set(doc(db, `salons/${salonId}/checklistRuns`, `tutorial_run_${p.id}`), {
        id: `tutorial_run_${p.id}`,
        checklistId: 'tutorial_checklist_operacional',
        checklistTitle: 'Avaliação Diária do Profissional — Operacional',
        checklistType: 'professional_daily_evaluation',
        scoringMode: 'rating_1_5',
        evaluationDate: todayStr,
        date: todayStr,
        evaluatedProfessionalId: p.id,
        evaluatedProfessionalName: p.name,
        evaluatorName: 'Débora Azevedo',
        attendanceStatus: isPresent ? 'present' : 'absent',
        categoryScores: isPresent ? categoryScores : {},
        totalScore: isPresent ? totalScore : 0,
        maxScore: 40,
        completionPercentage: isPresent ? (totalScore / 40) * 100 : 0,
        classification: isPresent ? (i % 2 === 0 ? 'Excelente' : 'Muito bom') : 'Falta Registrada',
        observations: isPresent
          ? 'Excelente desempenho técnico e cuidado no atendimento às clientes.'
          : 'Ausência justificada com aviso prévio à gerência.',
        absenceReason: !isPresent ? 'Folga programada' : '',
        createdAt: now,
        updatedAt: now,
      });
    }

    // Notificações operacionais
    runsBatch.set(doc(db, `salons/${salonId}/notifications`, 'tutorial_notif_1'), {
      id: 'tutorial_notif_1',
      type: 'appointment_confirmed',
      title: 'Confirmação automática via WhatsApp',
      message: 'Helena Vasconcelos e Priscila Andrade confirmaram os horários de amanhã.',
      date: todayStr,
      read: false,
      createdAt: now - 3600000,
    });
    runsBatch.set(doc(db, `salons/${salonId}/notifications`, 'tutorial_notif_2'), {
      id: 'tutorial_notif_2',
      type: 'alert',
      title: 'Alerta de estoque mínimo',
      message: '2 itens de uso interno (Pó Descolorante e Shampoo Lavatório) estão abaixo do estoque mínimo.',
      date: todayStr,
      actionUrl: '/dashboard/estoque',
      read: false,
      createdAt: now - 1800000,
    });
    await safeCommit(runsBatch, 'ChecklistRunsAndNotifications');

    // 11. CRM 360° (Configurações, Atendentes, Respostas Rápidas, Campanhas, Conversas e Funil)
    const crmBatch = writeBatch(db);
    crmBatch.set(doc(db, `salons/${salonId}/crmSettings`, 'config'), {
      ...DEFAULT_CRM_SETTINGS,
      id: 'config',
      updatedAt: now,
    });

    const attendants: CrmAttendant[] = [
      {
        id: 'tutorial_att_debora',
        professionalId: 'tutorial_debora',
        name: 'Débora Azevedo',
        email: 'debora@demo.lumiereos.com',
        permission: 'admin',
        isOnline: true,
        useSignature: true,
        canDeleteCards: true,
        canAssumeConversations: true,
        conversationsHandled: 42,
        messagesSent: 186,
        avgFirstResponseMs: 140000,
        scheduledCount: 18,
        generatedRevenue: 14250,
        lastSeenAt: now,
        createdAt: now - 86400000 * 30,
        updatedAt: now,
      },
      {
        id: 'tutorial_att_rute',
        professionalId: 'tutorial_rute',
        name: 'Rute Almeida',
        email: 'rute@demo.lumiereos.com',
        permission: 'attendant',
        isOnline: true,
        useSignature: true,
        canDeleteCards: false,
        canAssumeConversations: true,
        conversationsHandled: 64,
        messagesSent: 248,
        avgFirstResponseMs: 95000,
        scheduledCount: 27,
        generatedRevenue: 19680,
        lastSeenAt: now,
        createdAt: now - 86400000 * 30,
        updatedAt: now,
      },
    ];
    for (const att of attendants) {
      crmBatch.set(doc(db, `salons/${salonId}/crmAttendants`, att.id), att);
    }

    for (const qr of DEFAULT_QUICK_REPLIES) {
      const qrId = `preset_${qr.shortcut}`;
      crmBatch.set(doc(db, `salons/${salonId}/crmQuickReplies`, qrId), {
        id: qrId,
        ...qr,
        usageCount: 14,
        createdAt: now,
        updatedAt: now,
      });
    }

    const campaignDemoStats: Record<string, { enabled: boolean; sentCount: number; deliveredCount: number; repliedCount: number; convertedBookings: number; recoveredRevenue: number; csatSum: number; csatCount: number }> = {
      confirmation: { enabled: true, sentCount: 142, deliveredCount: 140, repliedCount: 118, convertedBookings: 112, recoveredRevenue: 16800, csatSum: 0, csatCount: 0 },
      birthday: { enabled: true, sentCount: 28, deliveredCount: 28, repliedCount: 16, convertedBookings: 9, recoveredRevenue: 2430, csatSum: 0, csatCount: 0 },
      service_return: { enabled: true, sentCount: 64, deliveredCount: 62, repliedCount: 31, convertedBookings: 17, recoveredRevenue: 4980, csatSum: 0, csatCount: 0 },
      inactive_clients: { enabled: true, sentCount: 45, deliveredCount: 44, repliedCount: 19, convertedBookings: 8, recoveredRevenue: 2640, csatSum: 0, csatCount: 0 },
      post_service_csat: { enabled: true, sentCount: 86, deliveredCount: 85, repliedCount: 52, convertedBookings: 0, recoveredRevenue: 0, csatSum: 251, csatCount: 52 },
      promotion: { enabled: false, sentCount: 30, deliveredCount: 29, repliedCount: 11, convertedBookings: 5, recoveredRevenue: 1700, csatSum: 0, csatCount: 0 },
    };

    for (const camp of DEFAULT_CRM_CAMPAIGNS) {
      const stats = campaignDemoStats[camp.id];
      crmBatch.set(doc(db, `salons/${salonId}/crmCampaigns`, camp.id), {
        ...camp,
        enabled: stats ? stats.enabled : camp.enabled,
        metrics: stats
          ? {
              sentCount: stats.sentCount,
              deliveredCount: stats.deliveredCount,
              repliedCount: stats.repliedCount,
              convertedBookings: stats.convertedBookings,
              recoveredRevenue: stats.recoveredRevenue,
              csatSum: stats.csatSum,
              csatCount: stats.csatCount,
            }
          : camp.metrics,
        lastRunAt: now - 3600000 * 4,
        createdAt: now - 86400000 * 20,
        updatedAt: now,
      });
    }

    const sampleConversations: Array<{ conv: CrmConversation; opp: CrmOpportunity; messages: CrmMessage[] }> = [
      {
        conv: {
          id: 'wa_17991112210',
          salonId,
          clientId: clientsData[9].id,
          clientName: 'Beatriz Salles',
          clientPhone: '5517991112210',
          clientEmail: 'beatriz@demo.com',
          channel: 'whatsapp',
          status: 'awaiting_reply',
          handlingMode: 'ai',
          assignedAttendantId: '',
          assignedAttendantName: '',
          unreadCount: 1,
          lastMessageText: 'Queria saber o valor das mechas iluminadas e se tem horário sexta à tarde!',
          lastMessageAt: now - 420000,
          lastMessageDirection: 'inbound',
          lastInboundAt: now - 420000,
          origin: 'receptivo',
          opportunityId: 'tut_opp_1',
          opportunityNumber: 2041,
          createdAt: now - 420000,
          updatedAt: now - 420000,
        },
        opp: {
          id: 'tut_opp_1',
          opportunityNumber: 2041,
          conversationId: 'wa_17991112210',
          clientId: clientsData[9].id,
          clientName: 'Beatriz Salles',
          clientPhone: '5517991112210',
          stage: 'awaiting_reply',
          origin: 'receptivo',
          estimatedValue: 540,
          valueSource: 'ai',
          serviceInterest: 'Mechas Iluminadas Signature',
          waitingSince: now - 420000,
          notes: [],
          history: [
            { id: 'h1', action: 'created', detail: 'Lead captado via WhatsApp Receptivo', actorName: 'Lumi IA', createdAt: now - 420000 },
          ],
          createdAt: now - 420000,
          updatedAt: now - 420000,
        },
        messages: [
          {
            id: 'tut_msg_1a',
            conversationId: 'wa_17991112210',
            direction: 'inbound',
            senderType: 'client',
            senderName: 'Beatriz Salles',
            body: 'Olá! Vi o trabalho de vocês no Instagram. Queria saber o valor das mechas iluminadas e se tem horário sexta à tarde!',
            mediaType: 'text',
            deliveryStatus: 'read',
            createdAt: now - 420000,
          },
        ],
      },
      {
        conv: {
          id: 'wa_17991112206',
          salonId,
          clientId: clientsData[5].id,
          clientName: 'Talita Mendes',
          clientPhone: '5517991112206',
          clientEmail: 'talita@demo.com',
          channel: 'whatsapp',
          status: 'in_service',
          handlingMode: 'human',
          assignedAttendantId: 'tutorial_att_rute',
          assignedAttendantName: 'Rute Almeida',
          unreadCount: 0,
          lastMessageText: 'Perfeito! Reservei a Cabine 01 para você avaliar o combo facial.',
          lastMessageAt: now - 1500000,
          lastMessageDirection: 'outbound',
          lastInboundAt: now - 1800000,
          firstResponseAt: now - 1680000,
          firstResponseMs: 120000,
          origin: 'receptivo',
          opportunityId: 'tut_opp_2',
          opportunityNumber: 2042,
          createdAt: now - 3600000,
          updatedAt: now - 1500000,
        },
        opp: {
          id: 'tut_opp_2',
          opportunityNumber: 2042,
          conversationId: 'wa_17991112206',
          clientId: clientsData[5].id,
          clientName: 'Talita Mendes',
          clientPhone: '5517991112206',
          stage: 'interested',
          origin: 'receptivo',
          assignedAttendantId: 'tutorial_att_rute',
          assignedAttendantName: 'Rute Almeida',
          estimatedValue: 460,
          valueSource: 'manual',
          serviceInterest: 'Limpeza de Pele Diamante + Pacote',
          notes: [{ id: 'n1', text: 'Cliente pediu orçamento para pacote mensal facial.', authorId: 'tutorial_att_rute', authorName: 'Rute Almeida', createdAt: now - 1600000 }],
          history: [{ id: 'h2', action: 'stage_change', detail: 'Movida para Interessada após envio de proposta', actorName: 'Rute Almeida', createdAt: now - 1500000 }],
          createdAt: now - 3600000,
          updatedAt: now - 1500000,
        },
        messages: [
          {
            id: 'tut_msg_2a',
            conversationId: 'wa_17991112206',
            direction: 'inbound',
            senderType: 'client',
            senderName: 'Talita Mendes',
            body: 'Oi Rute! Vocês têm pacote de limpeza de pele com hidratação?',
            mediaType: 'text',
            deliveryStatus: 'read',
            createdAt: now - 1800000,
          },
          {
            id: 'tut_msg_2b',
            conversationId: 'wa_17991112206',
            direction: 'outbound',
            senderType: 'attendant',
            senderId: 'tutorial_att_rute',
            senderName: 'Rute Almeida',
            body: 'Oi Talita! Temos sim ✨ A Limpeza de Pele Diamante é R$ 250 e no plano de retorno conseguimos condição especial. Reservei a Cabine 01 para você avaliar!',
            mediaType: 'text',
            deliveryStatus: 'read',
            createdAt: now - 1500000,
          },
        ],
      },
      {
        conv: {
          id: 'wa_17991112202',
          salonId,
          clientId: clientsData[1].id,
          clientName: 'Priscila Andrade',
          clientPhone: '5517991112202',
          clientEmail: 'priscila@demo.com',
          channel: 'whatsapp',
          status: 'resolved',
          handlingMode: 'ai',
          assignedAttendantId: 'tutorial_att_debora',
          assignedAttendantName: 'Débora Azevedo',
          unreadCount: 0,
          lastMessageText: 'Confirmadíssima para amanhã às 16:00! Obrigada pelo carinho.',
          lastMessageAt: now - 5400000,
          lastMessageDirection: 'inbound',
          lastInboundAt: now - 5400000,
          firstResponseAt: now - 5380000,
          firstResponseMs: 20000,
          origin: 'confirmacao',
          opportunityId: 'tut_opp_3',
          opportunityNumber: 2043,
          createdAt: now - 7200000,
          updatedAt: now - 5400000,
        },
        opp: {
          id: 'tut_opp_3',
          opportunityNumber: 2043,
          conversationId: 'wa_17991112202',
          clientId: clientsData[1].id,
          clientName: 'Priscila Andrade',
          clientPhone: '5517991112202',
          stage: 'scheduled',
          origin: 'confirmacao',
          assignedAttendantId: 'tutorial_att_debora',
          assignedAttendantName: 'Débora Azevedo',
          estimatedValue: 240,
          valueSource: 'appointment',
          serviceInterest: 'Maquiagem Social Glow',
          linkedAppointmentId: 'tut_appt_fut_4',
          linkedAppointmentDate: shiftLocalDate(1),
          linkedAppointmentTime: '16:00',
          notes: [],
          history: [{ id: 'h3', action: 'confirmed', detail: 'Agendamento confirmado via Lumi WhatsApp', actorName: 'Lumi IA', createdAt: now - 5400000 }],
          createdAt: now - 7200000,
          updatedAt: now - 5400000,
        },
        messages: [
          {
            id: 'tut_msg_3a',
            conversationId: 'wa_17991112202',
            direction: 'outbound',
            senderType: 'ai',
            senderName: 'Lumi IA',
            body: 'Olá Priscila! ✨ Passando para confirmar seu horário de Maquiagem Social Glow no Lumiere Beauty Studio amanhã às 16:00. Podemos confirmar?',
            mediaType: 'text',
            deliveryStatus: 'read',
            createdAt: now - 6000000,
          },
          {
            id: 'tut_msg_3b',
            conversationId: 'wa_17991112202',
            direction: 'inbound',
            senderType: 'client',
            senderName: 'Priscila Andrade',
            body: 'Confirmadíssima para amanhã às 16:00! Obrigada pelo carinho.',
            mediaType: 'text',
            deliveryStatus: 'read',
            createdAt: now - 5400000,
          },
        ],
      },
      {
        conv: {
          id: 'wa_17991112209',
          salonId,
          clientId: clientsData[8].id,
          clientName: 'Camila Duarte',
          clientPhone: '5517991112209',
          clientEmail: 'camila.duarte@demo.com',
          channel: 'whatsapp',
          status: 'in_service',
          handlingMode: 'ai',
          unreadCount: 1,
          lastMessageText: 'Adorei o convite! Tem vaga para escova e corte na sexta?',
          lastMessageAt: now - 900000,
          lastMessageDirection: 'inbound',
          lastInboundAt: now - 900000,
          origin: 'marketing',
          opportunityId: 'tut_opp_4',
          opportunityNumber: 2044,
          createdAt: now - 86400000,
          updatedAt: now - 900000,
        },
        opp: {
          id: 'tut_opp_4',
          opportunityNumber: 2044,
          conversationId: 'wa_17991112209',
          clientId: clientsData[8].id,
          clientName: 'Camila Duarte',
          clientPhone: '5517991112209',
          stage: 'in_service',
          origin: 'marketing',
          estimatedValue: 245,
          valueSource: 'ai',
          serviceInterest: 'Reativação — Corte + Escova',
          notes: [],
          history: [{ id: 'h4', action: 'campaign_reply', detail: 'Respondeu à campanha de Reativação de Inativos', actorName: 'Lumi IA', createdAt: now - 900000 }],
          createdAt: now - 86400000,
          updatedAt: now - 900000,
        },
        messages: [
          {
            id: 'tut_msg_4a',
            conversationId: 'wa_17991112209',
            direction: 'outbound',
            senderType: 'ai',
            senderName: 'Lumi IA',
            body: 'Olá Camila, sentimos sua falta por aqui no Lumiere Beauty Studio! ✨ Temos horários especiais esta semana. Vamos agendar seu retorno?',
            mediaType: 'text',
            deliveryStatus: 'read',
            createdAt: now - 7200000,
          },
          {
            id: 'tut_msg_4b',
            conversationId: 'wa_17991112209',
            direction: 'inbound',
            senderType: 'client',
            senderName: 'Camila Duarte',
            body: 'Adorei o convite! Tem vaga para escova e corte na sexta?',
            mediaType: 'text',
            deliveryStatus: 'read',
            createdAt: now - 900000,
          },
        ],
      },
    ];

    for (const item of sampleConversations) {
      crmBatch.set(doc(db, `salons/${salonId}/crmConversations`, item.conv.id), item.conv);
      crmBatch.set(doc(db, `salons/${salonId}/crmOpportunities`, item.opp.id), item.opp);
      for (const msg of item.messages) {
        crmBatch.set(doc(db, `salons/${salonId}/crmConversations/${item.conv.id}/messages`, msg.id), msg);
      }
    }

    const sampleDispatches = [
      { id: 'tut_disp_1', campaignId: 'confirmation', campaignType: 'confirmation', clientId: clientsData[1].id, clientName: 'Priscila Andrade', clientPhone: '5517991112202', status: 'converted', renderedMessage: 'Confirmação de horário enviada com sucesso.', convertedRevenue: 240, dispatchedAt: now - 6000000, createdAt: now - 6000000 },
      { id: 'tut_disp_2', campaignId: 'inactive_clients', campaignType: 'inactive_clients', clientId: clientsData[8].id, clientName: 'Camila Duarte', clientPhone: '5517991112209', status: 'replied', renderedMessage: 'Convite de retorno para clientes inativos.', dispatchedAt: now - 7200000, createdAt: now - 7200000 },
      { id: 'tut_disp_3', campaignId: 'post_service_csat', campaignType: 'post_service_csat', clientId: clientsData[0].id, clientName: 'Helena Vasconcelos', clientPhone: '5517991112201', status: 'replied', renderedMessage: 'Pesquisa de satisfação pós-atendimento.', csatRating: 5, dispatchedAt: now - 86400000, createdAt: now - 86400000 },
      { id: 'tut_disp_4', campaignId: 'service_return', campaignType: 'service_return', clientId: clientsData[6].id, clientName: 'Betânia Costa', clientPhone: '5517991112207', status: 'converted', renderedMessage: 'Lembrete de retorno de manutenção.', convertedRevenue: 340, dispatchedAt: now - 86400000 * 2, createdAt: now - 86400000 * 2 },
    ];
    for (const disp of sampleDispatches) {
      crmBatch.set(doc(db, `salons/${salonId}/crmCampaignDispatches`, disp.id), disp);
    }

    await safeCommit(crmBatch, 'Crm360Data');

    return {
      success: true,
      message: 'Conta demonstração populada com todos os módulos ativos.',
      seeded: true,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Erro ao preparar conta demonstração.';
    console.error('[ensureTutorialSalon] Erro:', error);
    return { success: false, message };
  }
}

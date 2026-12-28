import { initializeTestEnvironment, RulesTestEnvironment, TokenOptions } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { describe, beforeAll, afterAll, beforeEach, it, expect } from 'vitest';
import { doc, getDoc, setDoc, updateDoc, collection, Timestamp } from 'firebase/firestore';

describe('LumièreOS Firestore Rules Tests', () => {
  let testEnv: RulesTestEnvironment;
  const salonId = 'test_salon_123';
  const receptionistUid = 'user_receptionist_456';
  const professionalUid = 'user_professional_789';

  beforeAll(async () => {
    try {
      testEnv = await initializeTestEnvironment({
        projectId: 'lumiereos-11a95',
        firestore: {
          rules: readFileSync('firestore.rules', 'utf8'),
          // Support either local host/port or fallback configuration
          host: '127.0.0.1',
          port: parseInt(process.env.FIRESTORE_EMULATOR_PORT || '8085', 10),
        }
      });
    } catch (error: any) {
      console.error('\n❌ ERRO: Não foi possível inicializar o ambiente de testes do Firestore Emulator.');
      console.error('Causa provável: O Firestore Emulator não está ativo ou o Java Runtime Environment (JRE) não está instalado no ambiente de execução.');
      console.error('Para rodar os testes localmente com o emulator:');
      console.error('1. Garanta que o Java (JRE 8+) esteja instalado.');
      console.error('2. Execute: npm run test:rules\n');
      throw new Error(`[Emulator Offline / JRE Missing] ${error?.message || error}`);
    }
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  it('permite que recepcionista (receptionist) leia e grave checklistRuns', async () => {
    // 1. Setup mock user database profile
    const setupEnv = testEnv.unauthenticatedContext();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      // Setup the receptionist user profile in root users
      await setDoc(doc(db, 'users', receptionistUid), {
        fullName: 'Amanda Recepcionista',
        email: 'amanda@salao.com',
        role: 'receptionist',
        salonId: salonId,
        isActive: true,
        createdAt: Date.now()
      });
    });

    // 2. Perform actions as receptionist
    const receptionistContext = testEnv.authenticatedContext(receptionistUid, {
      uid: receptionistUid,
      email: 'amanda@salao.com',
      email_verified: true
    } as any);
    
    const db = receptionistContext.firestore();
    const runRef = doc(db, `salons/${salonId}/checklistRuns/run_today`);

    // Receptionist creates a checklistRun
    await expect(
      setDoc(runRef, {
        checklistId: 'standard_checklist_1',
        date: '2026-06-18',
        completedItems: ['item_1', 'item_2'],
        completionPercentage: 100,
        createdAt: Date.now(),
        updatedAt: Date.now()
      })
    ).resolves.not.toThrow();

    // Receptionist reads a checklistRun
    await expect(getDoc(runRef)).resolves.toBeDefined();
  });

  it('NÃO permite que recepcionista (receptionist) edite taxa de comissão de profissionais', async () => {
    // 1. Setup mock user profiles
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      // Receptionist profile
      await setDoc(doc(db, 'users', receptionistUid), {
        fullName: 'Amanda Recepcionista',
        email: 'amanda@salao.com',
        role: 'receptionist',
        salonId: salonId,
        isActive: true
      });
      // Professional profile
      await setDoc(doc(db, `salons/${salonId}/professionals/${professionalUid}`), {
        id: professionalUid,
        name: 'Carlos Cabelos',
        role: 'professional',
        isActive: true,
        commissionRate: 30
      });
    });

    // 2. Try to edit as receptionist
    const receptionistContext = testEnv.authenticatedContext(receptionistUid, {
      uid: receptionistUid,
      email: 'amanda@salao.com',
      email_verified: true
    } as any);

    const db = receptionistContext.firestore();
    const profRef = doc(db, `salons/${salonId}/professionals/${professionalUid}`);

    // Receptionist tries to edit professional's commission rate -> MUST be blocked
    await expect(
      updateDoc(profRef, {
        commissionRate: 50
      })
    ).rejects.toThrow();
  });

  it('NÃO permite que um profissional edite a sua própria taxa de comissão', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      // Professional user doc in root users
      await setDoc(doc(db, 'users', professionalUid), {
        fullName: 'Carlos Cabelos',
        email: 'carlos@salao.com',
        role: 'professional',
        salonId: salonId,
        isActive: true
      });
      // Professional doc in subcollection
      await setDoc(doc(db, `salons/${salonId}/professionals/${professionalUid}`), {
        id: professionalUid,
        name: 'Carlos Cabelos',
        role: 'professional',
        isActive: true,
        commissionRate: 30,
        userId: professionalUid,
        professionalId: professionalUid
      });
    });

    const professionalContext = testEnv.authenticatedContext(professionalUid, {
      uid: professionalUid,
      email: 'carlos@salao.com',
      email_verified: true
    } as any);

    const db = professionalContext.firestore();
    const profRef = doc(db, `salons/${salonId}/professionals/${professionalUid}`);

    // Professional tries to edit their own commission rate -> MUST be blocked
    await expect(
      updateDoc(profRef, {
        commissionRate: 50
      })
    ).rejects.toThrow();
  });

  it('garante que apenas Platform Admins conseguem ler ou listar a coleção authAuditLogs', async () => {
    // Grava um log com privilégios desativados para o teste de leitura
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'authAuditLogs', 'test_log_1'), {
        id: 'test_log_1',
        userIdentifier: 'user_comum',
        action: 'login',
        createdAt: Date.now()
      });
    });

    // 1. Usuário comum tenta ler -> Bloqueado
    const userContext = testEnv.authenticatedContext('user_comum', {
      uid: 'user_comum',
      email: 'user@salao.com'
    } as any);
    const dbUser = userContext.firestore();
    await expect(getDoc(doc(dbUser, 'authAuditLogs', 'test_log_1'))).rejects.toThrow();

    // 2. Platform Admin tenta ler -> Permitido
    const adminContext = testEnv.authenticatedContext('admin_uid', {
      uid: 'admin_uid',
      email: 'admin@salao.com',
      role: 'platform_admin'
    } as any);
    const dbAdmin = adminContext.firestore();
    await expect(getDoc(doc(dbAdmin, 'authAuditLogs', 'test_log_1'))).resolves.toBeDefined();
  });

  it('permite que usuário comum grave seu próprio log com userIdentifier correspondente e sem campos restritos', async () => {
    const userContext = testEnv.authenticatedContext('user_comum', {
      uid: 'user_comum',
      email: 'user@salao.com'
    } as any);
    const dbUser = userContext.firestore();

    // Gravação válida com UID
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_uid_valid'), {
        userIdentifier: 'user_comum',
        action: 'login',
        createdAt: Date.now()
      })
    ).resolves.not.toThrow();

    // Gravação válida com Email
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_email_valid'), {
        userIdentifier: 'user@salao.com',
        action: 'login',
        createdAt: Date.now()
      })
    ).resolves.not.toThrow();

    // Gravação inválida com userIdentifier divergente -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_invalid_id'), {
        userIdentifier: 'outro_usuario',
        action: 'login',
        createdAt: Date.now()
      })
    ).rejects.toThrow();
  });

  it('NÃO permite que usuário comum grave log contendo campos restritos (role, salonId, privileges, admin, platform_admin)', async () => {
    const userContext = testEnv.authenticatedContext('user_comum', {
      uid: 'user_comum',
      email: 'user@salao.com'
    } as any);
    const dbUser = userContext.firestore();

    // Campo 'role' presente -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_with_role'), {
        userIdentifier: 'user_comum',
        action: 'login',
        role: 'platform_admin',
        createdAt: Date.now()
      })
    ).rejects.toThrow();

    // Campo 'salonId' presente -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_with_salonId'), {
        userIdentifier: 'user_comum',
        action: 'login',
        salonId: 'some_salon',
        createdAt: Date.now()
      })
    ).rejects.toThrow();

    // Campo 'privileges' presente -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_with_privileges'), {
        userIdentifier: 'user_comum',
        action: 'login',
        privileges: 'all',
        createdAt: Date.now()
      })
    ).rejects.toThrow();

    // Campo 'admin' presente -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_with_admin'), {
        userIdentifier: 'user_comum',
        action: 'login',
        admin: true,
        createdAt: Date.now()
      })
    ).rejects.toThrow();

    // Campo 'platform_admin' presente -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_with_plat'), {
        userIdentifier: 'user_comum',
        action: 'login',
        platform_admin: true,
        createdAt: Date.now()
      })
    ).rejects.toThrow();
  });

  it('NÃO permite atualizar um log existente após sua criação (imutabilidade)', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'authAuditLogs', 'immutable_log_99'), {
        userIdentifier: 'user_comum',
        action: 'login',
        createdAt: Date.now()
      });
    });

    const userContext = testEnv.authenticatedContext('user_comum', {
      uid: 'user_comum',
      email: 'user@salao.com'
    } as any);
    const dbUser = userContext.firestore();

    await expect(
      updateDoc(doc(dbUser, 'authAuditLogs', 'immutable_log_99'), {
        action: 'malicious_update'
      })
    ).rejects.toThrow();
  });

  it('valida os tipos de dados estritamente em authAuditLogs (createdAt como int, userIdentifier e action como string)', async () => {
    const userContext = testEnv.authenticatedContext('user_comum', {
      uid: 'user_comum',
      email: 'user@salao.com'
    } as any);
    const dbUser = userContext.firestore();

    // createdAt como string -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_invalid_createdAt_type'), {
        userIdentifier: 'user_comum',
        action: 'login',
        createdAt: '2026-06-18'
      })
    ).rejects.toThrow();

    // action como boolean -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_invalid_action_type'), {
        userIdentifier: 'user_comum',
        action: true,
        createdAt: Date.now()
      })
    ).rejects.toThrow();

    // userIdentifier como array -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_invalid_user_type'), {
        userIdentifier: ['user_comum'],
        action: 'login',
        createdAt: Date.now()
      })
    ).rejects.toThrow();
  });

  it('reconhece Platform Admin globalmente via custom claims, users/uid.role ou platformAdmins/uid', async () => {
    // 1. Setup platformAdmins/admin_doc e users/admin_user_role
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'platformAdmins', 'admin_by_doc'), { active: true });
      await setDoc(doc(db, 'users', 'admin_by_user_role'), { role: 'platform_admin' });
    });

    // A. Platform Admin via Custom Claim -> Pode ler qualquer coisa (ex: salons/qualquer)
    const contextClaim = testEnv.authenticatedContext('claim_admin', {
      uid: 'claim_admin',
      role: 'platform_admin'
    } as any);
    await expect(getDoc(doc(contextClaim.firestore(), 'salons/qualquer'))).resolves.toBeDefined();

    // B. Platform Admin via platformAdmins/{uid} -> Pode ler qualquer coisa
    const contextDoc = testEnv.authenticatedContext('admin_by_doc', {
      uid: 'admin_by_doc'
    } as any);
    await expect(getDoc(doc(contextDoc.firestore(), 'salons/qualquer'))).resolves.toBeDefined();

    // C. Platform Admin via users/{uid}.role === 'platform_admin' -> Pode ler qualquer coisa
    const contextUserRole = testEnv.authenticatedContext('admin_by_user_role', {
      uid: 'admin_by_user_role'
    } as any);
    await expect(getDoc(doc(contextUserRole.firestore(), 'salons/qualquer'))).resolves.toBeDefined();
  });

  it('garante que a claim admin=true NÃO concede Platform Admin', async () => {
    const contextAdminClaim = testEnv.authenticatedContext('admin_claim_user', {
      uid: 'admin_claim_user',
      admin: true
    } as any);
    await expect(getDoc(doc(contextAdminClaim.firestore(), 'salons/qualquer'))).rejects.toThrow();
  });

  it('garante que role=platform_admin continua concedendo Platform Admin', async () => {
    const contextRoleClaim = testEnv.authenticatedContext('role_claim_user', {
      uid: 'role_claim_user',
      role: 'platform_admin'
    } as any);
    await expect(getDoc(doc(contextRoleClaim.firestore(), 'salons/qualquer'))).resolves.toBeDefined();
  });

  it('garante que platform_admin=true continua concedendo Platform Admin', async () => {
    const contextPlatClaim = testEnv.authenticatedContext('plat_claim_user', {
      uid: 'plat_claim_user',
      platform_admin: true
    } as any);
    await expect(getDoc(doc(contextPlatClaim.firestore(), 'salons/qualquer'))).resolves.toBeDefined();
  });

  it('valida os detalhes (details) em authAuditLogs e bloqueia usuários anônimos', async () => {
    // A. Usuário anônimo/não autenticado -> Bloqueado de gravar log
    const anonContext = testEnv.unauthenticatedContext();
    const dbAnon = anonContext.firestore();
    await expect(
      setDoc(doc(dbAnon, 'authAuditLogs', 'log_anon'), {
        userIdentifier: 'some_uid',
        action: 'login',
        createdAt: Date.now()
      })
    ).rejects.toThrow();

    // Usuário comum autenticado
    const userContext = testEnv.authenticatedContext('user_comum', {
      uid: 'user_comum',
      email: 'user@salao.com'
    } as any);
    const dbUser = userContext.firestore();

    // B. Details ausente -> Permitido
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_no_details'), {
        userIdentifier: 'user_comum',
        action: 'login',
        createdAt: Date.now()
      })
    ).resolves.toBeDefined();

    // C. Details como string -> Permitido
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_string_details'), {
        userIdentifier: 'user_comum',
        action: 'login',
        details: 'Algum detalhe em string',
        createdAt: Date.now()
      })
    ).resolves.toBeDefined();

    // D. Details como null -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_null_details'), {
        userIdentifier: 'user_comum',
        action: 'login',
        details: null,
        createdAt: Date.now()
      })
    ).rejects.toThrow();

    // E. Details como objeto -> Bloqueado
    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'log_obj_details'), {
        userIdentifier: 'user_comum',
        action: 'login',
        details: { chave: 'valor' },
        createdAt: Date.now()
      })
    ).rejects.toThrow();
  });

  it('garante que o payload gerado para logAuthAuditEvent é totalmente compatível com as regras', async () => {
    const userContext = testEnv.authenticatedContext('user_comum', {
      uid: 'user_comum',
      email: 'user@salao.com'
    } as any);
    const dbUser = userContext.firestore();

    // Payload idêntico ao gerado por logAuthAuditEvent
    const simulatedPayload = {
      id: 'mock_log_id_123',
      userIdentifier: 'user@salao.com',
      action: 'Primeiro Login',
      ip: '127.0.0.1',
      userAgent: 'Mozilla/5.0 ...',
      origin: 'https://lumiere.com',
      createdAt: Date.now()
    };

    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'mock_log_id_123'), simulatedPayload)
    ).resolves.toBeDefined();

    // Com details stringificado e cortado
    const simulatedPayloadWithDetails = {
      id: 'mock_log_id_456',
      userIdentifier: 'user@salao.com',
      action: 'Senha alterada',
      ip: '127.0.0.1',
      userAgent: 'Mozilla/5.0 ...',
      origin: 'https://lumiere.com',
      details: JSON.stringify({ device: 'mobile', success: true }).slice(0, 2000),
      createdAt: Date.now()
    };

    await expect(
      setDoc(doc(dbUser, 'authAuditLogs', 'mock_log_id_456'), simulatedPayloadWithDetails)
    ).resolves.toBeDefined();
  });

  it('impede criação fraudulenta de user admin e salão fraudulento', async () => {
    const userContext = testEnv.authenticatedContext('hacker', { uid: 'hacker' } as any);
    const db = userContext.firestore();
    
    // Fraude de usuário
    await expect(setDoc(doc(db, 'users', 'hacker'), {
      role: 'admin',
      salonId: 'outro_salao'
    })).rejects.toThrow();
    
    // Fraude de salão
    await expect(setDoc(doc(db, 'salons', 'meu_salao_falso'), {
      ownerId: 'hacker',
      plan: 'enterprise',
      subscriptionStatus: 'active',
      paymentStatus: 'paid',
      isActive: true
    })).rejects.toThrow();
  });

  it('impede alteração de founderAuthorized e paymentStatus', async () => {
    // Setup inicial pelo Admin
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'salons', 'salon_finance'), {
        ownerId: 'owner_finance',
        founderAuthorized: false,
        paymentStatus: 'pending',
        plan: 'starter'
      });
      await setDoc(doc(db, 'users', 'owner_finance'), {
        salonId: 'salon_finance',
        role: 'owner'
      });
    });

    const ownerContext = testEnv.authenticatedContext('owner_finance', { uid: 'owner_finance' } as any);
    const db = ownerContext.firestore();

    await expect(updateDoc(doc(db, 'salons', 'salon_finance'), {
      founderAuthorized: true
    })).rejects.toThrow();

    await expect(updateDoc(doc(db, 'salons', 'salon_finance'), {
      paymentStatus: 'paid'
    })).rejects.toThrow();
  });

  it('respeita as permissões que a proprietária tirou da recepção', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'salons', salonId), { ownerId: 'owner_x', name: 'Salão' });
      await setDoc(doc(db, 'users', receptionistUid), {
        fullName: 'Amanda', email: 'amanda@salao.com', role: 'receptionist', salonId,
        permissions: { agenda_cancel: false, comanda_cancel: false },
      });
      await setDoc(doc(db, 'salons', salonId, 'appointments', 'a1'), { status: 'scheduled', date: '2026-12-20', time: '10:00' });
      await setDoc(doc(db, 'salons', salonId, 'comandas', 'c1'), { status: 'checked_in', discount: 0 });
    });
    const db = testEnv.authenticatedContext(receptionistUid).firestore();
    const appt = doc(db, 'salons', salonId, 'appointments', 'a1');
    await expect(updateDoc(appt, { status: 'canceled' })).rejects.toThrow();
    await expect(updateDoc(appt, { status: 'confirmed' })).resolves.toBeUndefined();
    await expect(updateDoc(appt, { time: '11:00' })).resolves.toBeUndefined();
    const { deleteDoc } = await import('firebase/firestore');
    await expect(deleteDoc(doc(db, 'salons', salonId, 'comandas', 'c1'))).rejects.toThrow();
  });

  it('impede que a pessoa devolva a si mesma uma permissão tirada', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', receptionistUid), {
        fullName: 'Amanda', email: 'amanda@salao.com', role: 'receptionist', salonId,
        permissions: { agenda_cancel: false },
      });
    });
    const db = testEnv.authenticatedContext(receptionistUid, { email: 'amanda@salao.com' }).firestore();
    await expect(updateDoc(doc(db, 'users', receptionistUid), { permissions: {} })).rejects.toThrow();
  });

  it('respeita o que a proprietária liberou a mais para uma profissional', async () => {
    const proUid = 'pro_liberada';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'salons', salonId), { ownerId: 'owner_x', name: 'Salão' });
      await setDoc(doc(db, 'users', proUid), {
        fullName: 'Jonas', email: 'jonas@salao.com', role: 'professional', salonId,
        permissions: { agenda_create: true, area_financial: true },
      });
      await setDoc(doc(db, 'salons', salonId, 'appointments', 'a2'), { status: 'scheduled', date: '2026-12-20', time: '10:00' });
    });
    const db = testEnv.authenticatedContext(proUid).firestore();
    // Liberado: criar agendamento e usar o financeiro
    await expect(setDoc(doc(db, 'salons', salonId, 'appointments', 'novo'), { status: 'scheduled', date: '2026-12-21', time: '09:00' })).resolves.toBeUndefined();
    await expect(setDoc(doc(db, 'salons', salonId, 'financialTransactions', 't1'), { amount: 10 })).resolves.toBeUndefined();
    // Não liberado: remarcar (precisa de "editar") e mexer no estoque
    await expect(updateDoc(doc(db, 'salons', salonId, 'appointments', 'a2'), { time: '11:00' })).rejects.toThrow();
    await expect(setDoc(doc(db, 'salons', salonId, 'suppliers', 's1'), { name: 'X' })).rejects.toThrow();
  });

  it('impede que a pessoa libere permissões para si mesma', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', receptionistUid), {
        fullName: 'Amanda', email: 'amanda@salao.com', role: 'receptionist', salonId,
      });
    });
    const db = testEnv.authenticatedContext(receptionistUid, { email: 'amanda@salao.com' }).firestore();
    await expect(updateDoc(doc(db, 'users', receptionistUid), { permissions: { area_financial: true } })).rejects.toThrow();
  });

  it('impede leitura pública de appointments e salão', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'salons', 'salon_public'), {
        bookingEnabled: true
      });
      await setDoc(doc(db, 'salons', 'salon_public', 'appointments', 'app1'), {
        status: 'scheduled'
      });
    });

    const unauthContext = testEnv.unauthenticatedContext();
    const db = unauthContext.firestore();

    await expect(getDoc(doc(db, 'salons', 'salon_public'))).rejects.toThrow();
    await expect(getDoc(doc(db, 'salons', 'salon_public', 'appointments', 'app1'))).rejects.toThrow();
  });

  it('permite perfil pending mínimo e bloqueia salonId na criação do próprio usuário', async () => {
    const userContext = testEnv.authenticatedContext('pending_uid', {
      email: 'pending@email.com',
      email_verified: true,
    } as any);
    const db = userContext.firestore();

    await expect(setDoc(doc(db, 'users', 'pending_uid'), {
      id: 'pending_uid',
      email: 'pending@email.com',
      fullName: 'Usuário Pendente',
      phone: '17999999999',
      role: 'pending',
      salonId: null,
      onboardingStatus: 'pending_payment',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })).resolves.toBeUndefined();

    const otherContext = testEnv.authenticatedContext('pending_uid_2', {
      email: 'pending2@email.com',
      email_verified: true,
    } as any);
    await expect(setDoc(doc(otherContext.firestore(), 'users', 'pending_uid_2'), {
      id: 'pending_uid_2',
      email: 'pending2@email.com',
      fullName: 'Usuário Fraudulento',
      role: 'pending',
      salonId: 'salao_alheio',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })).rejects.toThrow();
  });

  it('permite owner criar pagamento manual válido e bloqueia manager', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'salons', 'salon_manual'), { ownerId: 'owner_manual' });
      await setDoc(doc(db, 'users', 'owner_manual'), {
        salonId: 'salon_manual', role: 'owner', email: 'owner@manual.com',
      });
      await setDoc(doc(db, 'users', 'manager_manual'), {
        salonId: 'salon_manual', role: 'manager', email: 'manager@manual.com',
      });
    });

    const payment = {
      status: 'reported',
      method: 'pix',
      provider: 'manual_pix',
      salonId: 'salon_manual',
      amount: 297,
      createdAt: Date.now(),
    };
    const ownerContext = testEnv.authenticatedContext('owner_manual', {
      email: 'owner@manual.com', email_verified: true,
    } as any);
    await expect(setDoc(
      doc(ownerContext.firestore(), 'salons', 'salon_manual', 'payments', 'pay_valid'),
      payment,
    )).resolves.toBeUndefined();

    const managerContext = testEnv.authenticatedContext('manager_manual', {
      email: 'manager@manual.com', email_verified: true,
    } as any);
    await expect(setDoc(
      doc(managerContext.firestore(), 'salons', 'salon_manual', 'payments', 'pay_manager'),
      payment,
    )).rejects.toThrow();
  });

  it('não concede acesso ao salão somente por ownerEmail coincidente', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'salons', 'salon_email_only'), {
        ownerId: 'owner_real',
        ownerEmail: 'email@coincidente.com',
      });
    });
    const attackerContext = testEnv.authenticatedContext('outro_uid', {
      email: 'email@coincidente.com',
      email_verified: true,
    } as any);
    await expect(getDoc(
      doc(attackerContext.firestore(), 'salons', 'salon_email_only'),
    )).rejects.toThrow();
  });

  it('impede leitura de convite por candidato e pagamento manual com campos extras', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'invites', 'invite123'), {
        id: 'invite123',
        salonId: 'salon_pay',
        salonName: 'Salão Pagamentos',
        invitedByUserId: 'owner_pay',
        invitedByName: 'Owner',
        invitedByEmail: 'owner@email.com',
        email: 'certo@email.com',
        inviteType: 'professional',
        role: 'professional',
        status: 'pending',
        expiresAt: Timestamp.fromMillis(Date.now() + 86400000),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await setDoc(doc(db, 'salons', 'salon_pay'), { ownerId: 'owner_pay' });
      await setDoc(doc(db, 'users', 'owner_pay'), {
        salonId: 'salon_pay',
        role: 'owner',
        email: 'owner@email.com',
      });
    });

    const wrongContext = testEnv.authenticatedContext('wrong', {
      email: 'errado@email.com',
      email_verified: true,
    } as any);
    await expect(getDoc(doc(wrongContext.firestore(), 'invites', 'invite123'))).rejects.toThrow();

    const ownerContext = testEnv.authenticatedContext('owner_pay', {
      email: 'owner@email.com',
      email_verified: true,
    } as any);
    await expect(setDoc(doc(ownerContext.firestore(), 'salons', 'salon_pay', 'payments', 'pay1'), {
      status: 'reported',
      method: 'pix',
      provider: 'manual_pix',
      salonId: 'salon_pay',
      amount: 100,
      createdAt: Date.now(),
      extraField: 'nao_permitido',
    })).rejects.toThrow();
  });

  it('bloqueia leitura e aceitação de convite pelo candidato no Client SDK', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'invites', 'invite_to_accept'), {
        id: 'invite_to_accept',
        salonId: 'salao_teste',
        salonName: 'Salão Teste',
        invitedByUserId: 'owner_uid',
        invitedByName: 'Owner',
        invitedByEmail: 'owner@email.com',
        email: 'candidato@email.com',
        inviteType: 'professional',
        role: 'professional',
        status: 'pending',
        expiresAt: Timestamp.fromMillis(Date.now() + 86400000),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const candidateContext = testEnv.authenticatedContext('candidato', {
      email: 'candidato@email.com',
      email_verified: true,
    } as any);
    const db = candidateContext.firestore();
    await expect(getDoc(doc(db, 'invites', 'invite_to_accept'))).rejects.toThrow();
    await expect(updateDoc(doc(db, 'invites', 'invite_to_accept'), {
      status: 'accepted',
      acceptedByUserId: 'candidato',
    })).rejects.toThrow();
  });

  it('permite owner e manager criarem convites válidos do próprio salão', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'users', 'owner_uid'), {
        salonId: 'salao_teste', role: 'owner', email: 'owner@email.com',
      });
      await setDoc(doc(db, 'users', 'manager_uid'), {
        salonId: 'salao_teste', role: 'manager', email: 'manager@email.com',
      });
    });

    const buildInvite = (id: string, uid: string, email: string) => ({
      id,
      salonId: 'salao_teste',
      salonName: 'Salão Teste',
      invitedByUserId: uid,
      invitedByName: uid,
      invitedByEmail: email,
      inviteType: 'professional',
      role: 'professional',
      email: 'novo@email.com',
      status: 'pending',
      expiresAt: Timestamp.fromMillis(Date.now() + 86400000),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const ownerContext = testEnv.authenticatedContext('owner_uid', {
      email: 'owner@email.com', email_verified: true,
    } as any);
    await expect(setDoc(
      doc(ownerContext.firestore(), 'invites', 'invite_owner'),
      buildInvite('invite_owner', 'owner_uid', 'owner@email.com'),
    )).resolves.toBeUndefined();

    const managerContext = testEnv.authenticatedContext('manager_uid', {
      email: 'manager@email.com', email_verified: true,
    } as any);
    await expect(setDoc(
      doc(managerContext.firestore(), 'invites', 'invite_manager'),
      buildInvite('invite_manager', 'manager_uid', 'manager@email.com'),
    )).resolves.toBeUndefined();
  });

  it('bloqueia criação de convite privilegiado ou para outro salão', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', 'owner_uid'), {
        salonId: 'salao_teste', role: 'owner', email: 'owner@email.com',
      });
    });
    const ownerContext = testEnv.authenticatedContext('owner_uid', {
      email: 'owner@email.com', email_verified: true,
    } as any);
    const db = ownerContext.firestore();
    const base = {
      salonName: 'Salão Teste',
      invitedByUserId: 'owner_uid',
      invitedByName: 'Owner',
      invitedByEmail: 'owner@email.com',
      inviteType: 'professional',
      email: 'novo@email.com',
      status: 'pending',
      expiresAt: Timestamp.fromMillis(Date.now() + 86400000),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await expect(setDoc(doc(db, 'invites', 'invite_priv_owner'), {
      ...base, id: 'invite_priv_owner', salonId: 'salao_teste', role: 'owner',
    })).rejects.toThrow();
    await expect(setDoc(doc(db, 'invites', 'invite_priv_admin'), {
      ...base, id: 'invite_priv_admin', salonId: 'salao_teste', role: 'admin',
    })).rejects.toThrow();
    await expect(setDoc(doc(db, 'invites', 'invite_outro_salao'), {
      ...base, id: 'invite_outro_salao', salonId: 'outro_salao', role: 'professional',
    })).rejects.toThrow();
  });

  it('permite function_link válido e bloqueia contador inicial fraudulento', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', 'owner_uid'), {
        salonId: 'salao_teste', role: 'owner', email: 'owner@email.com',
      });
    });
    const ownerContext = testEnv.authenticatedContext('owner_uid', {
      email: 'owner@email.com', email_verified: true,
    } as any);
    const db = ownerContext.firestore();
    const base = {
      salonId: 'salao_teste',
      salonName: 'Salão Teste',
      invitedByUserId: 'owner_uid',
      invitedByName: 'Owner',
      invitedByEmail: 'owner@email.com',
      inviteType: 'function_link',
      role: 'professional',
      category: 'Cabeleireiro',
      specialty: 'Cabeleireiro',
      professionalFunction: 'Cabeleireiro',
      maxUses: 5,
      email: null,
      invitedName: null,
      invitedPhone: null,
      status: 'pending',
      expiresAt: Timestamp.fromMillis(Date.now() + 86400000),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await expect(setDoc(doc(db, 'invites', 'function_valid'), {
      ...base, id: 'function_valid', usesCount: 0,
    })).resolves.toBeUndefined();
    await expect(setDoc(doc(db, 'invites', 'function_fraud'), {
      ...base, id: 'function_fraud', usesCount: 3,
    })).rejects.toThrow();
  });

  it('permite owner cancelar convite pending sem alterar campos estruturais', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'users', 'owner_uid'), {
        salonId: 'salao_teste', role: 'owner', email: 'owner@email.com',
      });
      await setDoc(doc(db, 'invites', 'invite_cancel_test'), {
        id: 'invite_cancel_test',
        salonId: 'salao_teste',
        salonName: 'Salão Teste',
        invitedByUserId: 'owner_uid',
        invitedByName: 'Owner',
        invitedByEmail: 'owner@email.com',
        inviteType: 'professional',
        role: 'professional',
        email: 'novo@email.com',
        status: 'pending',
        expiresAt: Timestamp.fromMillis(Date.now() + 86400000),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const ownerContext = testEnv.authenticatedContext('owner_uid', {
      email: 'owner@email.com', email_verified: true,
    } as any);
    const ref = doc(ownerContext.firestore(), 'invites', 'invite_cancel_test');
    await expect(updateDoc(ref, {
      status: 'canceled', updatedAt: Date.now(),
    })).resolves.toBeUndefined();
    await expect(updateDoc(ref, {
      salonId: 'outro_salao', status: 'canceled', updatedAt: Date.now(),
    })).rejects.toThrow();
  });



  // --- Conta demonstração somente leitura e isolamento entre salões ---
  const DEMO = 'tutorial_lumiere_studio';

  async function seedDemoAndVictim() {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'salons', DEMO), { id: DEMO, name: 'Demo', ownerId: 'demo_uid', ownerEmail: 'demo@lumiereos.com.br' });
      await setDoc(doc(db, 'salons', DEMO, 'appointments', 'a1'), { id: 'a1', salonId: DEMO });
      await setDoc(doc(db, 'users', 'demo_uid'), { id: 'demo_uid', role: 'owner', salonId: DEMO, isDemoUser: true });
      await setDoc(doc(db, 'salons', 'victim_salon'), { id: 'victim_salon', name: 'Salão Real', ownerId: 'victim_owner' });
      await setDoc(doc(db, 'salons', 'victim_salon', 'clients', 'c1'), { id: 'c1', name: 'Cliente real' });
      await setDoc(doc(db, 'users', 'attacker'), { id: 'attacker', role: 'pending', email: 'attacker@gmail.com' });
    });
  }

  it('demo: sessão is_demo lê o salão demo, mas não grava nada', async () => {
    await seedDemoAndVictim();
    const demoDb = testEnv.authenticatedContext('demo_uid', { email: 'demo@lumiereos.com.br', is_demo: true } as TokenOptions).firestore();
    await expect(getDoc(doc(demoDb, 'salons', DEMO, 'appointments', 'a1'))).resolves.toBeTruthy();
    await expect(setDoc(doc(demoDb, 'salons', DEMO, 'appointments', 'a2'), { id: 'a2' })).rejects.toThrow();
    await expect(updateDoc(doc(demoDb, 'salons', DEMO), { name: 'x' })).rejects.toThrow();
    await expect(setDoc(doc(demoDb, 'salons', DEMO, 'clients', 'x'), { id: 'x' })).rejects.toThrow();
    await expect(updateDoc(doc(demoDb, 'users', 'demo_uid'), { fullName: 'x' })).rejects.toThrow();
    await expect(getDoc(doc(demoDb, 'salons', 'victim_salon', 'clients', 'c1'))).rejects.toThrow();
  });

  it('demo: usuário comum não lê nem grava o salão demo', async () => {
    await seedDemoAndVictim();
    const db = testEnv.authenticatedContext('attacker', { email: 'attacker@gmail.com' }).firestore();
    await expect(getDoc(doc(db, 'salons', DEMO, 'appointments', 'a1'))).rejects.toThrow();
    await expect(setDoc(doc(db, 'salons', DEMO, 'appointments', 'a2'), { id: 'a2' })).rejects.toThrow();
    await expect(setDoc(doc(db, 'salons', DEMO), { id: DEMO })).rejects.toThrow();
  });

  it('demo: e-mail com a palavra "demo" não ganha acesso de demonstração', async () => {
    await seedDemoAndVictim();
    const db = testEnv.authenticatedContext('attacker', { email: 'mydemo123@gmail.com' }).firestore();
    await expect(updateDoc(doc(db, 'users', 'attacker'), { role: 'owner', salonId: 'victim_salon' })).rejects.toThrow();
    await expect(getDoc(doc(db, 'salons', DEMO, 'appointments', 'a1'))).rejects.toThrow();
  });

  it('isolamento: ninguém vira dono de outro salão passando pelo salão demo', async () => {
    await seedDemoAndVictim();
    const db = testEnv.authenticatedContext('attacker', { email: 'attacker@gmail.com' }).firestore();
    await expect(updateDoc(doc(db, 'users', 'attacker'), { salonId: DEMO, role: 'owner' })).rejects.toThrow();
    await expect(updateDoc(doc(db, 'users', 'attacker'), { salonId: 'victim_salon', role: 'owner' })).rejects.toThrow();
    await expect(getDoc(doc(db, 'salons', 'victim_salon', 'clients', 'c1'))).rejects.toThrow();
  });

  it('isolamento: ninguém se dá o papel platform_admin pelo próprio perfil', async () => {
    await seedDemoAndVictim();
    const db = testEnv.authenticatedContext('attacker', { email: 'attacker@gmail.com' }).firestore();
    await expect(updateDoc(doc(db, 'users', 'attacker'), { role: 'platform_admin' })).rejects.toThrow();
    const fresh = testEnv.authenticatedContext('newbie', { email: 'newbie@gmail.com' }).firestore();
    await expect(setDoc(doc(fresh, 'users', 'newbie'), { id: 'newbie', role: 'platform_admin', email: 'newbie@gmail.com' })).rejects.toThrow();
  });

  it('isolamento: dono ainda vincula o próprio perfil ao salão que é dele', async () => {
    await seedDemoAndVictim();
    const db = testEnv.authenticatedContext('victim_owner', { email: 'owner@salao.com' }).firestore();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', 'victim_owner'), { id: 'victim_owner', role: 'pending', email: 'owner@salao.com' });
    });
    await expect(updateDoc(doc(db, 'users', 'victim_owner'), { salonId: 'victim_salon', role: 'owner' })).resolves.toBeUndefined();
  });
});
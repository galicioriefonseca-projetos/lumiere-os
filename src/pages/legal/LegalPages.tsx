import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';

/**
 * Páginas legais públicas do LumièreOS: Política de Privacidade, Termos de Uso e
 * Instruções de Exclusão de Dados (exigidas pela Meta para publicar o app do WhatsApp).
 *
 * O texto descreve o que o sistema faz hoje. Qualquer mudança relevante no tratamento de
 * dados (novo fornecedor, nova finalidade) deve ser refletida aqui e na data de atualização.
 */

const LAST_UPDATED = '07 de dezembro de 2026';
const CONTROLLER_NAME = '64.020.678 LEANDRO PINTO FONSECA (GF Soluções Digitais)';
const CONTROLLER_CNPJ = '64.020.678/0001-19';
const CONTROLLER_CITY = "Estrela d'Oeste/SP";
const CONTACT_EMAIL = 'galicioriefonseca@gmail.com';

type Section = { title: string; body: React.ReactNode };

function LegalLayout({ title, intro, sections }: { title: string; intro: React.ReactNode; sections: Section[] }) {
  useEffect(() => {
    document.title = `${title} | LumièreOS`;
    window.scrollTo(0, 0);
  }, [title]);

  return (
    <div className="min-h-screen bg-[#FAF9F7] text-[#171717]">
      <header className="border-b border-[#E5E2DC] bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-4">
          <Link to="/" className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#171717]">
              <Sparkles className="h-3.5 w-3.5 text-[#D8C79F]" />
            </span>
            <span className="font-heading font-semibold text-base">
              Lumière<span className="text-[#9F844A]">OS</span>
            </span>
          </Link>
          <nav className="flex gap-4 text-xs text-[#55534F]">
            <Link to="/privacidade" className="hover:text-[#171717]">Privacidade</Link>
            <Link to="/termos" className="hover:text-[#171717]">Termos</Link>
            <Link to="/exclusao-de-dados" className="hover:text-[#171717]">Exclusão de dados</Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 py-10">
        <h1 className="font-heading text-3xl font-semibold">{title}</h1>
        <p className="mt-2 text-xs text-[#6B6B6B]">Última atualização: {LAST_UPDATED}</p>
        <div className="mt-6 space-y-3 text-sm leading-relaxed text-[#3A3936]">{intro}</div>

        <div className="mt-8 space-y-8">
          {sections.map((s, i) => (
            <section key={s.title}>
              <h2 className="font-heading text-lg font-semibold">
                {i + 1}. {s.title}
              </h2>
              <div className="mt-2 space-y-3 text-sm leading-relaxed text-[#3A3936]">{s.body}</div>
            </section>
          ))}
        </div>

        <footer className="mt-12 border-t border-[#E5E2DC] pt-6 text-xs text-[#6B6B6B]">
          <p>
            {CONTROLLER_NAME} · CNPJ {CONTROLLER_CNPJ} · {CONTROLLER_CITY}
          </p>
          <p className="mt-1">
            Contato sobre privacidade e dados pessoais:{' '}
            <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>
          </p>
        </footer>
      </main>
    </div>
  );
}

function Ul({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {items.map((it, i) => (
        <li key={i}>{it}</li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Política de Privacidade
// ---------------------------------------------------------------------------

export function PrivacyPolicyPage() {
  return (
    <LegalLayout
      title="Política de Privacidade"
      intro={
        <>
          <p>
            Esta política explica como o LumièreOS, sistema de gestão para salões de beleza, barbearias,
            clínicas de estética e spas, trata dados pessoais, em conformidade com a Lei Geral de Proteção de
            Dados (Lei nº 13.709/2018 — LGPD).
          </p>
          <p>
            O LumièreOS é operado por {CONTROLLER_NAME}, inscrito no CNPJ {CONTROLLER_CNPJ}, com sede em{' '}
            {CONTROLLER_CITY} ("nós").
          </p>
        </>
      }
      sections={[
        {
          title: 'Quem é responsável por cada dado',
          body: (
            <>
              <p>
                <strong>Dados da conta e da assinatura</strong> (de quem contrata e usa o sistema): nós somos o{' '}
                <strong>controlador</strong>.
              </p>
              <p>
                <strong>Dados dos clientes de cada estabelecimento</strong> (agenda, cadastro, histórico de
                atendimentos, conversas pelo WhatsApp): o <strong>estabelecimento</strong> que usa o LumièreOS é o
                controlador, e nós atuamos como <strong>operador</strong>, tratando esses dados apenas para
                prestar o serviço e conforme as instruções do estabelecimento.
              </p>
            </>
          ),
        },
        {
          title: 'Quais dados tratamos',
          body: (
            <Ul
              items={[
                'Cadastro de usuários: nome, e-mail, telefone, função no estabelecimento e credenciais de acesso (a senha é gerida pelo Firebase Authentication; não temos acesso a ela).',
                'Dados do estabelecimento: nome, CNPJ ou CPF, endereço, serviços, preços, equipe e configurações.',
                'Assinatura e pagamentos: plano contratado, status e histórico de cobranças. Os dados de cartão são processados diretamente pelo gateway de pagamento Asaas; o LumièreOS não armazena número de cartão.',
                'Clientes dos estabelecimentos: nome, telefone, e-mail, data de nascimento quando informada, agendamentos, serviços realizados, observações e preferências registradas pelo estabelecimento.',
                'Mensagens de WhatsApp, quando o estabelecimento conecta a API oficial do WhatsApp: número, nome de perfil, conteúdo das mensagens trocadas com o estabelecimento e status de entrega.',
                'Dados técnicos: registros de acesso, endereço IP, tipo de navegador e dispositivo, registros de erro e métricas de uso.',
              ]}
            />
          ),
        },
        {
          title: 'Para que usamos os dados',
          body: (
            <Ul
              items={[
                'Prestar o serviço contratado: agenda, cadastro, comandas, estoque, CRM, relatórios, metas, comissões e demais módulos.',
                'Enviar confirmações e lembretes de agendamento e permitir a conversa entre o estabelecimento e seus clientes pelo WhatsApp, quando o estabelecimento ativar essa função.',
                'Cobrar a assinatura e os serviços adicionais contratados.',
                'Oferecer os recursos de inteligência artificial (assistente Lumi), quando usados pelo estabelecimento.',
                'Garantir segurança, prevenir fraudes, corrigir erros e melhorar o sistema.',
                'Cumprir obrigações legais e regulatórias.',
              ]}
            />
          ),
        },
        {
          title: 'Bases legais',
          body: (
            <p>
              Tratamos dados com base na execução do contrato (art. 7º, V, da LGPD), no cumprimento de obrigação
              legal (art. 7º, II), no legítimo interesse para segurança e melhoria do serviço (art. 7º, IX) e,
              quando necessário, no consentimento (art. 7º, I). Para os dados dos clientes dos estabelecimentos, a
              definição da base legal cabe ao estabelecimento, como controlador.
            </p>
          ),
        },
        {
          title: 'Com quem compartilhamos',
          body: (
            <>
              <p>Não vendemos dados pessoais. Compartilhamos apenas com fornecedores necessários ao serviço:</p>
              <Ul
                items={[
                  'Google (Firebase): autenticação, banco de dados, notificações e métricas de uso.',
                  'Vercel: hospedagem do sistema.',
                  'Asaas: emissão e processamento de cobranças.',
                  'Meta (WhatsApp Business Platform): envio e recebimento de mensagens, quando o estabelecimento conecta seu número.',
                  'Provedores de inteligência artificial (atualmente Anthropic, modelos Claude): processamento das solicitações feitas ao assistente Lumi.',
                  'Resend: envio de e-mails transacionais.',
                  'Sentry: registro de erros técnicos.',
                  'Autoridades públicas, quando exigido por lei ou ordem judicial.',
                ]}
              />
              <p>
                Alguns desses fornecedores processam dados fora do Brasil, principalmente nos Estados Unidos. Nesses
                casos, a transferência ocorre para viabilizar o serviço contratado, com fornecedores que adotam
                medidas de segurança e proteção de dados.
              </p>
            </>
          ),
        },
        {
          title: 'Inteligência artificial',
          body: (
            <p>
              Quando o estabelecimento usa o assistente Lumi, o conteúdo enviado e os dados necessários para a
              resposta são processados pelo provedor de IA contratado. As respostas da IA são sugestões e podem
              conter erros; decisões importantes cabem sempre às pessoas do estabelecimento.
            </p>
          ),
        },
        {
          title: 'Por quanto tempo guardamos',
          body: (
            <p>
              Mantemos os dados enquanto a conta estiver ativa. Após o cancelamento, os dados podem ser excluídos ou
              anonimizados mediante solicitação, exceto aqueles que precisamos manter por obrigação legal (por
              exemplo, registros fiscais e de cobrança) ou para exercício regular de direitos.
            </p>
          ),
        },
        {
          title: 'Segurança',
          body: (
            <p>
              Adotamos controles de acesso por estabelecimento e por função, conexões criptografadas (HTTPS),
              autenticação em todas as rotas protegidas e criptografia de credenciais sensíveis, como os tokens de
              acesso ao WhatsApp. Nenhum sistema é totalmente imune a incidentes; se ocorrer um incidente relevante,
              comunicaremos os afetados e a ANPD conforme a lei.
            </p>
          ),
        },
        {
          title: 'Seus direitos',
          body: (
            <>
              <p>
                Você pode solicitar confirmação de tratamento, acesso, correção, anonimização, portabilidade,
                exclusão, informação sobre compartilhamento e revogação do consentimento (art. 18 da LGPD).
              </p>
              <p>
                Envie o pedido para{' '}
                <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>
                  {CONTACT_EMAIL}
                </a>
                . Se você é cliente de um estabelecimento que usa o LumièreOS, o pedido deve ser feito
                preferencialmente ao próprio estabelecimento; se chegar até nós, encaminharemos a ele. Veja também
                as <Link className="underline" to="/exclusao-de-dados">instruções de exclusão de dados</Link>.
              </p>
            </>
          ),
        },
        {
          title: 'Cookies e armazenamento local',
          body: (
            <p>
              Usamos armazenamento local do navegador e cookies necessários para manter a sessão, lembrar
              preferências e medir o uso do sistema. Você pode limpá-los nas configurações do navegador, mas
              algumas funções podem deixar de funcionar.
            </p>
          ),
        },
        {
          title: 'Alterações desta política',
          body: (
            <p>
              Podemos atualizar esta política. A data da última atualização fica no topo da página e mudanças
              relevantes serão comunicadas aos usuários do sistema.
            </p>
          ),
        },
      ]}
    />
  );
}

// ---------------------------------------------------------------------------
// Termos de Uso
// ---------------------------------------------------------------------------

export function TermsOfUsePage() {
  return (
    <LegalLayout
      title="Termos de Uso"
      intro={
        <p>
          Estes termos regulam o uso do LumièreOS, operado por {CONTROLLER_NAME}, CNPJ {CONTROLLER_CNPJ} ("nós"),
          pelo estabelecimento contratante e pelos usuários que ele cadastrar ("você"). Ao criar uma conta ou usar
          o sistema, você concorda com estes termos e com a{' '}
          <Link className="underline" to="/privacidade">Política de Privacidade</Link>.
        </p>
      }
      sections={[
        {
          title: 'O serviço',
          body: (
            <p>
              O LumièreOS é um software de gestão acessado pela internet (SaaS) para negócios do setor de beleza e
              estética. Os módulos disponíveis dependem do plano contratado e podem ser alterados, melhorados ou
              descontinuados, sempre buscando preservar as funções essenciais contratadas.
            </p>
          ),
        },
        {
          title: 'Conta e acesso',
          body: (
            <Ul
              items={[
                'Você deve fornecer informações verdadeiras e manter seus dados de acesso em sigilo.',
                'O estabelecimento é responsável pelos usuários que cadastra e pelas permissões que concede a cada um.',
                'Podemos suspender acessos em caso de uso indevido, risco à segurança ou violação destes termos.',
              ]}
            />
          ),
        },
        {
          title: 'Planos, pagamentos e cancelamento',
          body: (
            <Ul
              items={[
                'A assinatura é cobrada conforme o plano escolhido, por meio do gateway Asaas.',
                'O acesso pode ser suspenso em caso de pagamento em atraso, após aviso.',
                'Recursos com custo variável, como mensagens de WhatsApp e uso de inteligência artificial, podem ter cobrança separada da assinatura. Esses custos são sempre informados antes da contratação. As mensagens de WhatsApp enviadas pela API oficial são cobradas pela Meta diretamente na conta do WhatsApp Business do estabelecimento.',
                'Você pode cancelar a assinatura a qualquer momento; o cancelamento interrompe as próximas cobranças.',
              ]}
            />
          ),
        },
        {
          title: 'Responsabilidades do estabelecimento',
          body: (
            <Ul
              items={[
                'Como controlador dos dados dos seus clientes, o estabelecimento é responsável por ter base legal para tratá-los e por atender aos pedidos dos titulares.',
                'Ao usar o WhatsApp, o estabelecimento deve obter autorização dos clientes para receber mensagens, respeitar as políticas do WhatsApp Business e não enviar spam.',
                'É proibido usar o sistema para atividades ilegais, conteúdo ofensivo ou que viole direitos de terceiros.',
              ]}
            />
          ),
        },
        {
          title: 'Inteligência artificial',
          body: (
            <p>
              Os recursos de IA geram sugestões automáticas que podem conter erros ou imprecisões. Revise as
              respostas antes de usá-las. A IA não substitui avaliação profissional, e as decisões tomadas com base
              nelas são de responsabilidade do estabelecimento.
            </p>
          ),
        },
        {
          title: 'Disponibilidade e limitação de responsabilidade',
          body: (
            <p>
              Trabalhamos para manter o sistema disponível e seguro, mas não garantimos funcionamento ininterrupto.
              Dependemos de serviços de terceiros (hospedagem, banco de dados, pagamentos, WhatsApp, IA), que podem
              apresentar falhas fora do nosso controle. Na máxima extensão permitida por lei, nossa
              responsabilidade fica limitada ao valor pago pelo estabelecimento nos 12 meses anteriores ao evento.
            </p>
          ),
        },
        {
          title: 'Propriedade intelectual',
          body: (
            <p>
              O software, a marca LumièreOS e seus conteúdos pertencem a nós. Os dados inseridos pelo
              estabelecimento continuam sendo do estabelecimento.
            </p>
          ),
        },
        {
          title: 'Alterações destes termos',
          body: (
            <p>
              Podemos atualizar estes termos. Mudanças relevantes serão comunicadas com antecedência razoável. O uso
              continuado após a mudança significa concordância com a nova versão.
            </p>
          ),
        },
        {
          title: 'Lei aplicável e foro',
          body: (
            <p>
              Aplica-se a legislação brasileira. Fica eleito o foro da comarca a que pertence {CONTROLLER_CITY},
              ressalvados os casos em que a lei garanta foro diferente.
            </p>
          ),
        },
      ]}
    />
  );
}

// ---------------------------------------------------------------------------
// Exclusão de dados
// ---------------------------------------------------------------------------

export function DataDeletionPage() {
  return (
    <LegalLayout
      title="Instruções de Exclusão de Dados"
      intro={
        <p>
          Você pode pedir a exclusão dos seus dados pessoais tratados pelo LumièreOS, inclusive dados recebidos pelo
          WhatsApp. Veja abaixo como fazer.
        </p>
      }
      sections={[
        {
          title: 'Se você usa o LumièreOS (estabelecimento ou equipe)',
          body: (
            <>
              <p>
                Envie um e-mail para{' '}
                <a className="underline" href={`mailto:${CONTACT_EMAIL}?subject=Exclus%C3%A3o%20de%20dados`}>
                  {CONTACT_EMAIL}
                </a>{' '}
                com o assunto <strong>"Exclusão de dados"</strong>, a partir do e-mail cadastrado na conta, informando:
              </p>
              <Ul
                items={[
                  'nome completo e e-mail da conta;',
                  'nome do estabelecimento;',
                  'se deseja excluir apenas o seu usuário ou toda a conta do estabelecimento.',
                ]}
              />
            </>
          ),
        },
        {
          title: 'Se você é cliente de um estabelecimento (inclusive pelo WhatsApp)',
          body: (
            <>
              <p>
                O estabelecimento onde você é atendido é o responsável pelos seus dados. Peça a exclusão diretamente a
                ele. Se preferir, envie o pedido para{' '}
                <a className="underline" href={`mailto:${CONTACT_EMAIL}?subject=Exclus%C3%A3o%20de%20dados`}>
                  {CONTACT_EMAIL}
                </a>{' '}
                informando:
              </p>
              <Ul
                items={[
                  'seu nome e o número de telefone (WhatsApp) usado;',
                  'o nome do estabelecimento.',
                ]}
              />
              <p>Encaminharemos o pedido ao estabelecimento e apoiaremos a exclusão no sistema.</p>
            </>
          ),
        },
        {
          title: 'Prazo e o que acontece depois',
          body: (
            <Ul
              items={[
                'Confirmamos o recebimento e podemos pedir informações para confirmar sua identidade, para evitar que outra pessoa peça a exclusão dos seus dados.',
                'Respondemos em até 15 dias, conforme a LGPD.',
                'Excluímos ou anonimizamos os dados, exceto os que a lei nos obriga a manter (por exemplo, registros fiscais e de cobrança), que ficam guardados apenas pelo prazo legal.',
              ]}
            />
          ),
        },
      ]}
    />
  );
}

# Conector do Claude (MCP) para o CRM

O LumièreOS expõe um servidor MCP para que o Claude trabalhe no CRM de **um** salão:
ler o funil, criar leads, mudar etapa, marcar o próximo contato e adicionar notas.
Nenhuma ferramenta apaga dados.

## Como ligar

1. Entre no LumièreOS como dono (ou admin) do salão.
2. CRM > Configurações > **Conectar ao Claude** > **Gerar endereço do conector**.
3. Copie o endereço (ele aparece uma única vez). Formato:
   `https://<seu-domínio>/api/mcp/lmk.<salonId>.<segredo>`
4. No Claude: Configurações > Conectores > **Adicionar conector personalizado**.
   Cole o endereço e salve. Não é preciso preencher OAuth.

Para cortar o acesso: na mesma tela, clique em **Revogar**. O efeito é imediato.

## Ferramentas

| Ferramenta | O que faz |
| --- | --- |
| `crm_list_leads` | Lista leads (filtro por etapa e busca por nome, telefone, nicho, cidade). |
| `crm_get_lead` | Mostra um lead com notas e histórico recentes. |
| `crm_create_lead` | Cria lead. Não duplica telefone já existente. |
| `crm_update_lead` | Etapa, próximo contato, nicho, cidade, nome, telefone, valor, interesse. |
| `crm_add_note` | Adiciona nota. |
| `crm_list_follow_ups` | Leads abertos com próximo contato até a data (padrão: hoje em São Paulo). |
| `crm_list_clients` | Lista clientes (nome e telefone), somente leitura. |

Toda alteração entra no histórico do card com o autor "Claude (conector)".

## Segurança

- A chave tem o formato `lmk.<salonId>.<segredo>` (32 bytes aleatórios). O servidor guarda
  só o SHA-256 em `salons/{salonId}/integrationKeys/{hash}`; a chave em texto puro nunca é
  gravada nem registrada em log pelo app.
- Escopo: só o salão da chave e só o CRM. A conta demonstração não pode gerar chaves.
- Máximo de 5 chaves ativas por salão. Rate limit próprio (300 requisições / 15 min por IP),
  sem registrar o caminho da URL.
- A coleção `integrationKeys` não precisa de mudança em `firestore.rules`: a regra
  genérica de subcoleções já nega acesso de clientes (só o Admin SDK lê).
- Atenção: como o Claude não permite cabeçalhos personalizados em conectores, a chave vai
  no caminho da URL. Logs de plataforma (ex.: logs de requisição da Vercel, visíveis só para
  quem administra o projeto) podem mostrar o caminho. Se houver suspeita de vazamento,
  revogue a chave. O endpoint também aceita `Authorization: Bearer <chave>` em `POST /api/mcp`
  para clientes que permitem cabeçalho.
- Próximo passo sugerido: trocar a chave na URL por OAuth quando valer a pena.

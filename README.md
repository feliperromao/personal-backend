## Desenvolvimento local

O backend usa Node.js 26 a partir da versão 26.14.0. Na primeira configuração,
crie o arquivo local com `install -m 600 .env.example .env`. Use `chmod 600 .env`
para restringir a leitura de um arquivo existente.

Defina um `MONGODB_USER` próprio para o ambiente e gere valores independentes
para `APP_KEY` e `MONGODB_PWD` com duas chamadas a `openssl rand -hex 32`.
Crie `.env.mongo` com `install -m 600 .env.mongo.example .env.mongo` e
preencha a conta administrativa do banco com credenciais próprias. Somente o
container do MongoDB recebe esse arquivo. Na primeira inicialização, o MongoDB
cria a conta da aplicação em `admin`, com `readWrite` somente em `MONGODB_NAME`.
Execute `make build` para atualizar a imagem local e iniciar a API com o Compose.

A API exige `APP_KEY` com pelo menos 32 bytes e autenticação no MongoDB com
senha de pelo menos 16 bytes. Configure o banco com `MONGODB_URI` ou com
`MONGODB_HOST`, `MONGODB_USER` e `MONGODB_PWD` para o Compose.

## Deploy no Render com MongoDB Atlas

O arquivo `render.yaml` configura a API como um Web Service no plano gratuito,
com build, comando de inicialização e health check na rota `/`.

1. Crie um cluster no MongoDB Atlas e um usuário de banco dedicado ao ambiente.
2. Em **Connect > Drivers**, copie a connection string no formato
   `mongodb+srv://...`.
3. No Render, crie um **Blueprint** apontando para este repositório.
4. Informe `MONGODB_URI` e `FRONTEND_APP_URL` quando solicitado.
5. No Atlas, autorize as faixas de IP de saída mostradas em
   **Render > Service > Connect > Outbound**.

A variável `APP_KEY` é gerada automaticamente na configuração do Blueprint.
Em serviços existentes, confira as duas variáveis no painel do Render e
use valores distintos em cada ambiente. [Variáveis de ambiente no Render](https://render.com/docs/configure-environment-variables)

### Rotação de credenciais

1. Crie um novo usuário com uma senha gerada para o ambiente. Em volumes
   existentes do Compose, crie o usuário no MongoDB em `admin` com o volume
   montado. As variáveis de inicialização só criam usuários em volumes novos.
   [Usuários do MongoDB em Docker](https://www.mongodb.com/docs/manual/administration/install-community-docker/)
2. Atualize a URI ou as credenciais no ambiente da API, substitua `APP_KEY`
   por uma chave recém-gerada e recrie as instâncias da API. Os tokens da chave
   anterior passam a receber HTTP 401 e os usuários precisam entrar novamente.
3. Verifique a inicialização e o login com a nova configuração e revogue a
   credencial anterior do MongoDB.

### Migração de volumes existentes do Compose

O MongoDB 8.0 usa `.files/dbdata-v8`. Para migrar um volume anterior, pare
as escritas, desligue a instância anterior normalmente e faça um backup do
volume. Restaure o backup em um diretório separado e teste a leitura com a
versão original. Avance pela sequência de versões e atualize o FCV a cada
etapa conforme a documentação do MongoDB. Para volumes 4.2, a sequência é
4.4, 5.0, 6.0, 7.0 e 8.0.

No volume atualizado, crie a nova conta administrativa, autentique-se com
ela e limite a conta da aplicação a `readWrite` no banco configurado.
Confira as coleções, contagens e índices antes de iniciar a API com o novo
volume. Preserve o backup com acesso restrito até concluir a verificação.
Em produção, a porta do MongoDB é interna à rede do Compose. Em
desenvolvimento, a porta `27020` está disponível somente em `127.0.0.1`.
[Procedimento de upgrade do MongoDB](https://www.mongodb.com/docs/manual/release-notes/8.0-upgrade-standalone/)

## Google reCAPTCHA v3

Cadastre o domínio do frontend no [console do reCAPTCHA](https://www.google.com/recaptcha/admin/create) e preencha `RECAPTCHA_SITE_KEY` e `RECAPTCHA_SECRET_KEY` no `.env` do backend. No Render, preencha as duas variáveis de ambiente do serviço. Use `FRONTEND_APP_URL` com a origem do frontend e reinicie a API depois de alterar a configuração. Para desenvolvimento, use chaves próprias com `localhost` autorizado no console.

O frontend carrega a chave pública em tempo de execução. Login, cadastro e redefinição de senha exigem um novo token do Google a cada envio. A API confere a ação, o domínio e a pontuação mínima de 0,5.

As tentativas de autenticação são limitadas por origem e conta em janelas de
15 minutos. Quando a API estiver atrás de um proxy, informe os CIDRs dos
proxies de confiança em `TRUST_PROXY_CIDRS`, separados por vírgula. Com esse
campo vazio, o limite usa o IP da conexão direta.

O personal gera links de acesso para seus alunos, e o administrador gera links
para personals. Use a origem HTTPS da aplicação em `FRONTEND_APP_URL`. Cada
link expira em 20 minutos e substitui o link anterior da mesma conta. Envie-o
diretamente ao titular. A definição ou troca da senha encerra sessões anteriores.

### Sessões de navegador

O token de acesso dura 15 minutos e fica em memória. A renovação usa um cookie
`HttpOnly` válido por até sete dias. Em produção, sirva a API e o frontend via
HTTPS no mesmo site e configure `FRONTEND_APP_URL` com a origem exata do frontend.
Por exemplo, o frontend em `https://www.mypersonal.app.br` pode acessar uma API no
subdomínio `https://api.mypersonal.app.br`. A origem também é validada na renovação
e no logout para proteger as operações autenticadas pelo cookie.

## Autenticação no Android

Crie uma chave Android no reCAPTCHA Enterprise para o pacote `br.app.mypersonal`.
Use uma chave própria de homologação com suporte a instalações fora da Play Store
para verificar o APK de debug. Habilite a API de avaliações no projeto Google Cloud.
[Configuração do SDK Android](https://docs.cloud.google.com/recaptcha/docs/instrument-android-apps)

Configure as variáveis na API NestJS e publique a versão que contém as rotas
`/auth/android/*`:

| Variável | Valor |
| --- | --- |
| `RECAPTCHA_ANDROID_ENABLED` | Use `false` para pausar a verificação do Android. O padrão é `true`. |
| `RECAPTCHA_ANDROID_SITE_KEY` | ID público da chave Android |
| `RECAPTCHA_ANDROID_PROJECT_ID` | ID do projeto Google Cloud |
| `RECAPTCHA_ANDROID_API_KEY` | Chave de servidor restrita à API reCAPTCHA Enterprise |
| `RECAPTCHA_ANDROID_PACKAGE` | Pacote esperado na avaliação. Padrão `br.app.mypersonal` |

Com a proteção ativa, `GET /auth/android/recaptcha` disponibiliza apenas a chave pública. Login,
cadastro do personal, definição de senha por link e troca de senha validam uma avaliação do Google com
o token, a ação, o pacote esperado e a pontuação mínima de 0,5.
[Criação de avaliações móveis](https://docs.cloud.google.com/recaptcha/docs/create-assessment-mobile)

Para testar sem a chave Android, defina `RECAPTCHA_ANDROID_ENABLED=false` no ambiente
da API e reinicie o serviço. Use o APK a partir da versão 0.2.1. Nesse modo o app
consulta a configuração antes de iniciar o login, definir a senha por link ou alterar
a senha. A API continua validando as credenciais e limitando tentativas por IP e conta.
O reCAPTCHA web usa sua própria configuração. Para reativar a verificação Android,
configure as chaves e remova a variável ou defina `RECAPTCHA_ANDROID_ENABLED=true`.
[Limites de tentativas e CAPTCHA no guia da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#protect-against-automated-attacks)

A sessão Android usa um token de acesso em memória e uma credencial de renovação
enviada no corpo de `POST /auth/android/refresh` e `POST /auth/android/logout`.
A entrada e a renovação no Android aceitam contas de aluno e personal.
O cadastro nativo usa `POST /auth/android/register-personal` e emite uma sessão Android para a conta criada.
A renovação só aceita credenciais emitidas para o Android e expira em até sete
dias. O logout revoga a sessão e a troca de senha invalida sessões anteriores.
As telas autenticadas usam as rotas compartilhadas de perfil, progresso do
treino, anamnese, medidas e relatórios.

## Checkout e ativação de personals

O personal pode criar a conta em `/cadastro`. O catálogo usa os planos do admin e libera automaticamente planos com preço zero. Um plano pago fica pendente até o recebimento do webhook da Asaas. Se o personal já tiver um plano ativo, a troca para outro plano pago só muda os limites depois da confirmação. O plano pago escolhido pelo admin para o primeiro acesso aparece na tela de ativação ao entrar. O checkout faz uma cobrança avulsa por Pix ou cartão.

### Testar localmente com Sandbox

1. Configure o `.env` a partir de `.env.example`. Use `PAYMENT_PROVIDER=asaas`, `ASAAS_ENVIRONMENT=sandbox`, a chave da sua conta Sandbox em `ASAAS_API_KEY` e um token de 32 a 255 caracteres em `ASAAS_WEBHOOK_TOKEN`. No Docker Compose, mantenha a chave entre aspas simples para que o `$` seja preservado. Depois de editar o `.env`, recrie o container da API com `docker compose up -d --no-deps --force-recreate personal_app` para carregar os novos valores.
2. Ajuste `FRONTEND_APP_URL` para a origem do frontend local. Defina `PAYMENT_RETURN_URL=https://<endereço-da-api>/billing/return` com o mesmo túnel HTTPS usado pelo webhook. A rota pública recebe o navegador da Asaas e redireciona para `/assinatura` no frontend local. O acesso ao plano é confirmado pelo webhook.
3. Exponha a API local por um túnel HTTPS. No painel Sandbox da Asaas, cadastre `https://<endereço-da-api>/billing/webhooks/asaas` usando o valor de `ASAAS_WEBHOOK_TOKEN` como token de autenticação. Selecione `CHECKOUT_CREATED`, `CHECKOUT_PAID`, `CHECKOUT_CANCELED` e `CHECKOUT_EXPIRED` e use entrega sequencial.
4. No admin, cadastre ao menos um plano com preço zero e um com preço positivo. Abra `/cadastro`, escolha o plano pago e conclua o checkout com os dados de teste da Asaas. Confira o webhook no painel e a liberação na tela de assinatura. Repita com o plano gratuito e com uma troca em **Perfil → Gerenciar plano**.

[Ambiente Sandbox](https://docs.asaas.com/docs/sandbox) · [Cartões de teste](https://docs.asaas.com/docs/testando-pagamento-com-cart%C3%A3o-de-cr%C3%A9dito) · [Eventos de checkout](https://docs.asaas.com/docs/eventos-para-checkout)

`npm run test:billing` verifica o fluxo com MongoDB temporário e respostas simuladas da Asaas.

### Produção

Use `ASAAS_ENVIRONMENT=production`, credenciais da conta de produção e `FRONTEND_APP_URL` HTTPS. Configure os mesmos eventos na conta de produção, apontando para `/billing/webhooks/asaas` no domínio público da API. Mantenha bancos separados por ambiente. As chaves ficam exclusivamente no backend. Ao atualizar um banco existente, confira que os e-mails são únicos para que o MongoDB possa criar o índice de cadastro.

A chave usada pela API também precisa consultar cobranças em `GET /v3/payments`. A API guarda cada evento de checkout autenticado no MongoDB antes de confirmar a entrega. O processo de conciliação retoma os eventos pendentes e consulta a Asaas pela referência de checkouts cuja criação ficou sem resposta. Antes de liberar em produção, confirme no Sandbox que a conta envia a referência ou a URL de retorno no evento de criação e que a cobrança liquidada pode ser consultada pela mesma referência com o campo `checkoutSession`. Acompanhe eventos do MongoDB na coleção `checkoutinboxevents` sem `processedAt` que acumularem tentativas e confira os pagamentos correspondentes no painel da Asaas.

## Retenção após exclusão de aluno

- **Conta e dados de saúde.** A exclusão pelo personal responsável revoga o acesso e elimina o perfil, as credenciais, a anamnese e as medidas do cadastro. Um registro temporário mantém os identificadores necessários para concluir a limpeza.
- **Treinos e progresso.** As fichas atribuídas, as execuções vinculadas e as sessões de autenticação do aluno são eliminadas. O catálogo de exercícios e as fichas sem vínculo com o aluno são preservados.
- **Financeiro.** O histórico gerencial mantém a competência, o valor e a forma de pagamento por 24 meses completos após a competência. A limpeza remove nome, identificador do aluno e datas exatas do registro. Cada pagamento passa a usar um identificador próprio e aparece como “Aluno removido”. A API oculta registros expirados e o índice TTL do MongoDB os elimina. Esse prazo é uma política do histórico gerencial do aplicativo.

A exclusão retorna `204` depois de registrar a solicitação e retirar o acesso. A API tenta limpar as coleções imediatamente e repete a limpeza em segundo plano após um minuto para capturar gravações que já estavam em andamento. Falhas deixam o registro temporário disponível para novas tentativas após reinício. Monitore usuários com `deletion_pending_at` vencido e os avisos de limpeza pendente.

Inventarie separadamente as referências órfãs anteriores a essa versão. A tela financeira já oculta os nomes de quem não tem mais cadastro. Aplique a política de retenção aos backups com acesso restrito e revise as exclusões ocorridas depois da data de qualquer backup restaurado, antes de reabrir a aplicação.

O contrato `PaymentProvider` em `src/billing/payment-provider.ts` define criação, cancelamento e leitura autenticada de webhooks. Para trocar de provedor, implemente o contrato e registre o adaptador no `BillingModule` com o nome correspondente em `PAYMENT_PROVIDER`.

## Vídeos dos exercícios

O personal pode enviar um MP4 de até 20 MB ao cadastrar ou editar um exercício próprio. O administrador tem o mesmo controle em **Administração → Exercícios padrão**. Os MP4 enviados ao S3 são privados. A API inclui links CloudFront assinados por até cinco minutos nas respostas autorizadas. O MongoDB guarda o endereço sem assinatura. Os links de plataformas externas seguem as permissões dessas plataformas.

1. Use um bucket S3 com acesso público bloqueado e conceda `s3:GetObject` à distribuição CloudFront por meio de um Origin Access Control. [Configuração do OAC na AWS](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html)
2. Configure o comportamento `exercise-videos/*` para exigir URLs assinadas por um grupo de chaves confiável, aceitar apenas `GET` e `HEAD` e desabilitar o cache. Invalide `/exercise-videos/*` ao ativar essa regra e verifique que uma URL sem assinatura recebe HTTP 403. [Grupo de chaves do CloudFront](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-trusted-signers.html)
3. Use uma credencial IAM com `s3:PutObject` e `s3:DeleteObject` limitados a `exercise-videos/*` e `cloudfront:CreateInvalidation` para a distribuição usada pela API.
4. Preencha `AWS_REGION`, `AWS_S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `CLOUDFRONT_BASE_URL`, `CLOUDFRONT_DISTRIBUTION_ID`, `CLOUDFRONT_PUBLIC_KEY_ID` e `CLOUDFRONT_PRIVATE_KEY_BASE64` no ambiente do backend. Use a origem HTTPS da distribuição, sem caminho, e codifique a chave privada PEM em base64. Preencha `AWS_SESSION_TOKEN` se a credencial AWS for temporária.

A exclusão e a substituição removem o objeto anterior do S3 e invalidam seu caminho na distribuição. A fila de limpeza mantém a operação pendente até a AWS aceitar a invalidação. O CloudFront ainda precisa distribuir a invalidação pelas bordas.

## TODO
- [x] Login
- [x] Proteger rotas de criar usuarios aluno
- [x] Proteter rota de criar usuarios personal
- [x] implementar cache para salvar dados do usuario e utilizar na buscar do login e nos guards de autenticação

## ideias
- implementar chat com personal durante a execução de um treino
- implementar modulo de nutricionista
- implementar agenda do personal:
  - informar os dias e horarios que tem agendamento com os alunos
  - implemetar confirmação do aluno se irá comparecer ao treino no dia


# CRUD
**Cadatros de recursos da aplicação**

## users
- [x] criar usuario aluno
- [x] criar usuario personal
- [x] editar aluno
- [ ] editar personal
- [x] excluir aluno
- [ ] excluir personal
- [x] redefinir senha aluno
- [x] redefinir senha personal

## exercises
- [x] criar exercicio
- [x] editar exercicio
- [x] excluir exercicio
- [x] listar exercicios

## trainings
- [x] criar treino
- [x] editar treino
- [x] excluir treino
- [x] listar treinos

## training progress
- [x] iniciar treino
- [x] finalizar treino
- [x] cancelar treino

# Casos de uso
## Ator personal
- [x] fazer login
- [x] cadastro de alunos
- [ ] consultar dados de aluno
- [x] cadastro de exercicios
- [x] cadastro de treinos

## Ator aluno
- [x] fazer login
- [ ] atualizar o perfil
  - peso, altura, objetivo (perda de peso, ganho de massa magra)
- [x] listar os treinos disponiveis
- [x] iniciar um treino
- [x] cancelar treino
- [x] finalizar um treino
  - informar feedback do treino
  - informar comentario sobre o treino (opcional)
- [ ] consultar relatório de treinos finalizados

## Ator nutricionista
- [ ] fazer login
- [ ] criar plano para aluno
- [ ] consultar dados do aluno

# Agenda da Família

Agenda, finanças, metas, lista de presentes e notas fiscais da família, em português. Roda na **Vercel** com **Neon Postgres** e **Vercel Blob privado**. Cada pessoa entra com um PIN de 6 dígitos.

## 1. Configure a sua família

Tudo o que é da sua família fica em [`family.config.json`](family.config.json):

| Campo | O que é |
|---|---|
| `appName` | Nome que aparece no topo e na tela de login. |
| `place` | Texto curto no canto da tela, como a cidade. |
| `timeZone` | Fuso horário no formato IANA: `Australia/Perth` (WA), `Australia/Darwin` (NT), `Australia/Adelaide` (SA), `Australia/Brisbane` (QLD), `Australia/Sydney` (NSW e ACT), `Australia/Melbourne` (VIC) ou `Australia/Hobart` (TAS). O horário de verão é ajustado sozinho. |
| `currency` | Moeda no formato ISO. Na Austrália, `AUD`. |
| `members` | As pessoas da família. |

Cada membro tem:

- `id`: identificador curto, com letras minúsculas, números ou hífen. Não mude depois de começar a usar.
- `name`: nome exibido.
- `login`: `true` se a pessoa entra com PIN.
- `owner`: `true` para uma única pessoa. Ela abre a agenda pela primeira vez e cria os dados iniciais.
- `google` e `email`: para ligar o Google Agenda (opcional, veja o passo 5). Membros sem login, como uma criança, podem ter a agenda conectada por um adulto.
- `aliases`: apelidos reconhecidos em "Adicionar por voz", como `["mãe", "mamãe"]`.

## 2. Teste no seu computador

Precisa do Node.js 24.

```bash
npm ci
npm run dev
```

Abra http://localhost:3000. O modo local usa um banco em memória (nada fica salvo) e mostra no terminal os PINs de teste: o primeiro membro com login usa `123456`, o segundo `123457`, e assim por diante.

`npm test` roda os testes automáticos.

## 3. Crie os PINs

```bash
npm run pin
```

O comando pede um PIN diferente para cada pessoa e imprime o valor de `FAMILY_PIN_HASHES`. Os PINs não ficam salvos em lugar nenhum, só o resultado protegido.

## 4. Publique na Vercel

1. Coloque este código num repositório **privado** no seu GitHub.
2. Na Vercel, **Add New → Project** e importe o repositório. Framework: **Other**. O resto já está em `vercel.json`.
3. Em **Storage**, crie um banco **Neon Postgres** e conecte ao projeto. Ele cria a variável `DATABASE_URL`.
4. Em **Storage**, crie um **Blob** com acesso **Private** e conecte ao projeto. Ele cria `BLOB_READ_WRITE_TOKEN`.
5. Em **Settings → Environment Variables**, crie `FAMILY_PIN_HASHES` com o valor do passo 3, marcada como sensível.
6. No seu computador, copie `.env.example` para `.env.local`, preencha `DATABASE_URL` com o valor da Vercel e rode `npm run db:setup` para criar as tabelas.
7. Faça **Redeploy**. A pessoa marcada como `owner` entra primeiro.

Revise os planos antes de aceitar qualquer cobrança. Os planos gratuitos da Vercel, do Neon e do Blob costumam bastar para uma família.

## 5. Google Agenda (opcional)

1. No [Google Cloud Console](https://console.cloud.google.com/), crie um projeto, ative a **Google Calendar API** e configure a tela de consentimento OAuth.
2. Crie uma credencial **OAuth client ID** do tipo **Web application** com o redirect `https://SEU-DOMINIO.vercel.app/api/google/callback`.
3. Na Vercel, crie `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` e `GOOGLE_TOKEN_KEY`. A chave é aleatória, de 32 bytes em base64:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

4. Marque `google: true` e preencha `email` de cada pessoa em `family.config.json`. O app só aceita a conta Google com o mesmo email.

## Dados e anexos

- Os dados da família ficam no Postgres, não no código. Use **Exportar backup** (em Configurações → Dados) de vez em quando.
- O backup JSON não inclui os arquivos das notas fiscais, que ficam no Blob.
- As notas fiscais aceitam JPG ou PDF de até 4 MB.
- Não envie `.env.local` nem backups para o GitHub.

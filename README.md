# forge-mvp

A [Next.js](https://nextjs.org) app. It uses the Anthropic API to generate
estimates and Groq (Whisper) to transcribe audio.

## Getting Started

**Prerequisites:** Node.js 20+ and npm.

1. **Clone and install dependencies**

   ```bash
   git clone https://github.com/get1threaded-duna/forge-mvp.git
   cd forge-mvp
   npm install
   ```

2. **Configure environment variables**

   Copy the example file and fill in your API keys:

   ```bash
   cp .env.example .env.local
   ```

   | Variable | Required for | Where to get it |
   | --- | --- | --- |
   | `ANTHROPIC_API_KEY` | AI estimate generation | https://console.anthropic.com/ |
   | `GROQ_API_KEY` | Audio transcription (Whisper) | https://console.groq.com/ |

   `.env.local` is gitignored — keep your real keys out of version control.

3. **Run the development server**

   ```bash
   npm run dev
   ```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Available scripts

- `npm run dev` — start the development server
- `npm run build` — production build
- `npm start` — serve the production build
- `npm run lint` — run ESLint

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

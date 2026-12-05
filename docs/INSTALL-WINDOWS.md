# Instalasi di Windows

1. Pasang **Node.js 22 LTS atau lebih baru** dari https://nodejs.org dan **Git** dari https://git-scm.com.
2. Buka PowerShell atau Command Prompt:

```powershell
node -v      # harus v22.13+
git clone https://github.com/ryujin-hue/ntxa-backend.git
cd ntxa-backend
npm install
npm run setup
npm start
```

3. Buka **http://localhost:3000**.

Berhenti dengan `Ctrl+C`. Data ada di folder `storage/` (jangan dibagikan; berisi session WhatsApp).
Jika Windows Firewall bertanya, cukup izinkan akses privat. NTXA hanya mendengarkan localhost.

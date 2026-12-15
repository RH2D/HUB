/*
 * RH3D Hub settings. This file is public (it is on GitHub Pages), and that is fine:
 * nothing here is secret. The Google client ID and the Apps Script URLs are useless
 * without signing in to an allowed Google account, which each backend checks itself.
 * Do NOT put email addresses, keys or passwords here.
 */
window.HUB_CONFIG = {
  title: "RH3D Tools",

  // Google Cloud > APIs & Services > Credentials > your Web client > Client ID
  googleClientId: "568400647303-piu3vcfa96lkodaghpgaoef9h2leu319.apps.googleusercontent.com",

  // One entry per tool. Each tool is a folder under tools/ with its own Apps Script backend.
  //   id    short name, same as the folder name
  //   api   the tool's Apps Script web app URL (ends in /exec)
  //   icon  an SVG in the tool's folder
  //   backend  instead of api: use another tool's backend (by id)
  tools: [
    {
      id: "ledger",
      name: "Ledger",
      description: "Income, expenses, plan and audience",
      path: "tools/ledger/",
      icon: "tools/ledger/icon.svg",
      api: "https://script.google.com/macros/s/AKfycbzKzZvst_eMaRJgRdIrMXKN_58HqBGxeQthVuMRCTsAtFEne3QiO2kQdaP5xAI5Gp7D/exec"
    },
    {
      id: "filament",
      name: "Filament",
      description: "Spools, stock and labels",
      path: "tools/filament/",
      icon: "tools/filament/icon.svg",
      api: "https://script.google.com/macros/s/AKfycbw03Eu3PjwZDapL6iUSNjN6mVgqho4CnHjRckGuIA32UtbzbUicVuSE_c2AVNflvklpYg/exec"
    },
    {
      id: "dashboard",
      name: "Dashboard",
      description: "Today, this week and your goals on one screen",
      path: "tools/dashboard/",
      icon: "tools/dashboard/icon.svg",
      backend: "ledger"          // reads the plan, calendar and money from the Ledger's Apps Script
    },
    {
      id: "todo",
      name: "To-do",
      description: "Areas, projects and tasks, today and this week",
      path: "tools/todo/",
      icon: "tools/todo/icon.svg",
      backend: "ledger"          // keeps everything in the Ledger's Plan tab
    }
  ]
};

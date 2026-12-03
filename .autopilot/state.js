window.STATE =
{
  "version": 2,
  "slug": "estimate-workflows",
  "dir": "2026-12-03-estimate-workflows--wip",
  "title": "Сохранение, PDF и быстродействие смет",
  "mode": "semi",
  "depth": "normal",
  "tier": "T0",
  "briefFile": "2026-12-03-brief.md",
  "memoryFile": "AGENTS.md",
  "memoryOwner": "autopilot",
  "skillDir": "C:/Users/Administrator/.agents/skills/autopilot",
  "baseCommit": null,
  "startedAt": "2026-12-03T17:47:37+03:00",
  "updatedAt": "2026-12-03T17:50:15+03:00",
  "finishedAt": null,
  "stages": [
    {
      "id": "preflight",
      "status": "done",
      "startedAt": "2026-12-03T17:47:37+03:00",
      "finishedAt": "2026-12-03T17:47:52+03:00"
    },
    {
      "id": "manifest",
      "status": "done",
      "startedAt": "2026-12-03T17:47:52+03:00",
      "finishedAt": "2026-12-03T17:48:15+03:00"
    },
    {
      "id": "briefing",
      "status": "skipped",
      "startedAt": "2026-12-03T17:48:15+03:00",
      "finishedAt": "2026-12-03T17:48:26+03:00",
      "note": "Восемь решений уже согласованы прошлым отчётом и запросом пользователя"
    },
    {
      "id": "spec",
      "status": "done",
      "startedAt": "2026-12-03T17:48:27+03:00",
      "finishedAt": "2026-12-03T17:49:50+03:00"
    },
    {
      "id": "plan",
      "status": "active",
      "startedAt": "2026-12-03T17:49:50+03:00"
    },
    {
      "id": "build",
      "status": "pending"
    },
    {
      "id": "review",
      "status": "pending"
    },
    {
      "id": "final",
      "status": "pending"
    }
  ],
  "requirements": {
    "total": 8,
    "done": 0,
    "inTicket": 8,
    "inSpec": 0,
    "placeholder": 0,
    "deferred": 0,
    "dropped": 0
  },
  "tickets": [
    {
      "id": "01",
      "title": "Согласованная работа редактора, истории, экспорта и десктопного окна",
      "requirements": [
        "R01",
        "R02",
        "R03",
        "R04",
        "R05",
        "R06",
        "R07",
        "R08"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "App.tsx",
        "components/",
        "contexts/",
        "hooks/",
        "services/",
        "electron/",
        "e2e/"
      ],
      "review": "нет",
      "model": "сильная",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    }
  ],
  "tests": null,
  "debt": {
    "placeholders": [],
    "assumptions": [],
    "emptyEnv": []
  },
  "additions": [],
  "coverage": {
    "found": 4,
    "fixed": 4,
    "deferred": 0,
    "items": []
  },
  "concerns": [],
  "blind": null,
  "beats": [
    "2026-12-03T17:47:37+03:00",
    "2026-12-03T17:47:52+03:00",
    "2026-12-03T17:48:14+03:00",
    "2026-12-03T17:48:15+03:00",
    "2026-12-03T17:48:26+03:00",
    "2026-12-03T17:48:27+03:00",
    "2026-12-03T17:49:49+03:00",
    "2026-12-03T17:49:50+03:00",
    "2026-12-03T17:50:13+03:00",
    "2026-12-03T17:50:14+03:00",
    "2026-12-03T17:50:15+03:00"
  ],
  "rev": 12,
  "waiting": null,
  "waits": [],
  "log": [
    {
      "t": "2026-12-03T17:47:37+03:00",
      "k": "init"
    },
    {
      "t": "2026-12-03T17:47:52+03:00",
      "k": "stage",
      "id": "manifest",
      "act": "start"
    },
    {
      "t": "2026-12-03T17:48:15+03:00",
      "k": "stage",
      "id": "briefing",
      "act": "start"
    },
    {
      "t": "2026-12-03T17:48:26+03:00",
      "k": "stage",
      "id": "briefing",
      "act": "skip",
      "note": "Восемь решений уже согласованы прошлым отчётом и запросом пользователя"
    },
    {
      "t": "2026-12-03T17:48:27+03:00",
      "k": "gate",
      "g": "G1",
      "ok": false,
      "open": 8,
      "total": 8
    },
    {
      "t": "2026-12-03T17:48:27+03:00",
      "k": "stage",
      "id": "spec",
      "act": "start"
    },
    {
      "t": "2026-12-03T17:49:49+03:00",
      "k": "gate",
      "g": "G2",
      "ok": true,
      "found": 4,
      "fixed": 4,
      "deferred": 0
    },
    {
      "t": "2026-12-03T17:49:50+03:00",
      "k": "stage",
      "id": "plan",
      "act": "start"
    },
    {
      "t": "2026-12-03T17:50:13+03:00",
      "k": "tier",
      "v": "T0"
    },
    {
      "t": "2026-12-03T17:50:14+03:00",
      "k": "tickets",
      "n": 1
    },
    {
      "t": "2026-12-03T17:50:15+03:00",
      "k": "gate",
      "g": "G3",
      "ok": true,
      "problems": 0
    }
  ],
  "reqList": [
    {
      "id": "R01",
      "text": "«Присваивать каждой новой смете свой номер при любом способе сохранения.»",
      "status": "in-ticket"
    },
    {
      "id": "R02",
      "text": "«Перед сменой сметы предлагать сохранить правки, как при нажатии «Назад к истории».»",
      "status": "in-ticket"
    },
    {
      "id": "R03",
      "text": "«Перед пересчётом дождаться загрузки расценок. При количестве 2 и цене 300 ₽ клиент должен получить итог 600 ₽ в обоих случаях.»",
      "status": "in-ticket"
    },
    {
      "id": "R04",
      "text": "«Формировать PDF из текущего черновика, включая последние правки.»",
      "status": "in-ticket"
    },
    {
      "id": "R05",
      "text": "«Использовать местную дату и для отображения, и для фильтра.»",
      "status": "in-ticket"
    },
    {
      "id": "R06",
      "text": "«Обновлять признак несохранённых правок только при его смене, а список команд собирать при открытии поиска.»",
      "status": "in-ticket"
    },
    {
      "id": "R07",
      "text": "«Брать версии из уже сгруппированного списка.»",
      "status": "in-ticket"
    },
    {
      "id": "R08",
      "text": "«Загружать значок из dist, чтобы окно находило его и после установки.»",
      "status": "in-ticket"
    }
  ],
  "gates": {
    "G1": {
      "ok": false,
      "at": "2026-12-03T17:48:27+03:00",
      "open": 8,
      "total": 8
    },
    "G2": {
      "ok": true,
      "at": "2026-12-03T17:49:49+03:00",
      "found": 4,
      "fixed": 4,
      "deferred": 0
    },
    "G3": {
      "ok": true,
      "at": "2026-12-03T17:50:15+03:00",
      "problems": 0
    }
  },
  "result": null
}

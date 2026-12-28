(function () {
  const SYNC_FILENAME = "prompt-dojo-sync.json";
  const CONFIG_STORAGE_KEY = "prompt_dojo_gist_config_v1";

  function buildSyncPayload(state) {
    const s = state || {};
    return {
      schemaVersion: 1,
      updatedAt: s.updatedAt || new Date().toISOString(),
      drafts: s.drafts && typeof s.drafts === "object" ? s.drafts : {},
      submissions: Array.isArray(s.submissions) ? s.submissions : [],
      vault: Array.isArray(s.vault) ? s.vault : [],
      manualChecks:
        s.manualChecks && typeof s.manualChecks === "object"
          ? s.manualChecks
          : {},
    };
  }

  function itemTimestamp(item) {
    if (!item || typeof item !== "object") return 0;
    const raw = item.updatedAt || item.createdAt || "";
    const ts = Date.parse(raw);
    return Number.isFinite(ts) ? ts : 0;
  }

  function mergeById(localList, remoteList) {
    const map = new Map();
    const localArr = Array.isArray(localList) ? localList : [];
    const remoteArr = Array.isArray(remoteList) ? remoteList : [];

    for (const item of localArr) {
      if (item && item.id) {
        map.set(item.id, item);
      }
    }
    for (const item of remoteArr) {
      if (!item || !item.id) continue;
      if (!map.has(item.id)) {
        map.set(item.id, item);
      } else {
        const existing = map.get(item.id);
        if (itemTimestamp(item) >= itemTimestamp(existing)) {
          map.set(item.id, item);
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => itemTimestamp(b) - itemTimestamp(a)
    );
  }

  function mergeSyncState(localState, remotePayload) {
    const local = buildSyncPayload(localState);
    if (!remotePayload || typeof remotePayload !== "object") {
      return local;
    }
    const remote = buildSyncPayload(remotePayload);

    const localTs = Date.parse(local.updatedAt || "") || 0;
    const remoteTs = Date.parse(remote.updatedAt || "") || 0;
    const preferRemote = remoteTs >= localTs;

    const drafts = {};
    const draftKeys = new Set([
      ...Object.keys(local.drafts),
      ...Object.keys(remote.drafts),
    ]);
    for (const key of draftKeys) {
      const lVal = local.drafts[key];
      const rVal = remote.drafts[key];
      if (preferRemote) {
        drafts[key] =
          rVal !== undefined && rVal !== "" ? rVal : lVal !== undefined ? lVal : "";
      } else {
        drafts[key] =
          lVal !== undefined && lVal !== "" ? lVal : rVal !== undefined ? rVal : "";
      }
    }

    const manualChecks = {};
    const checkKeys = new Set([
      ...Object.keys(local.manualChecks),
      ...Object.keys(remote.manualChecks),
    ]);
    for (const key of checkKeys) {
      const lObj = local.manualChecks[key];
      const rObj = remote.manualChecks[key];
      if (preferRemote) {
        manualChecks[key] = { ...(lObj || {}), ...(rObj || {}) };
      } else {
        manualChecks[key] = { ...(rObj || {}), ...(lObj || {}) };
      }
    }

    return {
      schemaVersion: 1,
      updatedAt:
        remoteTs > localTs ? remote.updatedAt : local.updatedAt || new Date().toISOString(),
      drafts,
      submissions: mergeById(local.submissions, remote.submissions),
      vault: mergeById(local.vault, remote.vault),
      manualChecks,
    };
  }

  function findSyncGistInList(gists) {
    if (!Array.isArray(gists)) return null;
    return (
      gists.find(
        (g) =>
          g &&
          g.files &&
          Object.prototype.hasOwnProperty.call(g.files, SYNC_FILENAME)
      ) || null
    );
  }

  function gistHeaders(token) {
    return {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
  }

  async function parseGistJsonResponse(res, fallbackMsg) {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || `${fallbackMsg} (HTTP ${res.status})`);
    }
    return data;
  }

  async function pullFromGist({ token, gistId, fetchImpl }) {
    const doFetch = fetchImpl || globalThis.fetch;
    if (!token || !gistId) {
      throw new Error("缺少 GitHub Token 或 Gist ID");
    }
    const res = await doFetch(
      `https://api.github.com/gists/${encodeURIComponent(gistId)}`,
      {
        method: "GET",
        headers: gistHeaders(token),
      }
    );
    const data = await parseGistJsonResponse(res, "拉取云端 Gist 失败");
    const file = data.files && data.files[SYNC_FILENAME];
    if (!file || !file.content) {
      return null;
    }
    return JSON.parse(file.content);
  }

  async function pushToGist({ token, gistId, payload, fetchImpl }) {
    const doFetch = fetchImpl || globalThis.fetch;
    if (!token || !gistId) {
      throw new Error("缺少 GitHub Token 或 Gist ID");
    }
    const res = await doFetch(
      `https://api.github.com/gists/${encodeURIComponent(gistId)}`,
      {
        method: "PATCH",
        headers: gistHeaders(token),
        body: JSON.stringify({
          files: {
            [SYNC_FILENAME]: {
              content: JSON.stringify(buildSyncPayload(payload), null, 2),
            },
          },
        }),
      }
    );
    return parseGistJsonResponse(res, "推送云端 Gist 失败");
  }

  async function findOrCreateSyncGist({ token, initialPayload, fetchImpl }) {
    const doFetch = fetchImpl || globalThis.fetch;
    if (!token) {
      throw new Error("请先输入 GitHub Personal Access Token");
    }
    const listRes = await doFetch("https://api.github.com/gists?per_page=100", {
      method: "GET",
      headers: gistHeaders(token),
    });
    const gists = await parseGistJsonResponse(listRes, "验证 GitHub Token 失败");
    const existing = findSyncGistInList(gists);
    if (existing) {
      const remotePayload = await pullFromGist({
        token,
        gistId: existing.id,
        fetchImpl: doFetch,
      });
      return {
        gistId: existing.id,
        created: false,
        remotePayload,
      };
    }

    const payload = buildSyncPayload(initialPayload || {});
    const createRes = await doFetch("https://api.github.com/gists", {
      method: "POST",
      headers: gistHeaders(token),
      body: JSON.stringify({
        description: "Prompt Dojo 提示词道场私人同步数据",
        public: false,
        files: {
          [SYNC_FILENAME]: {
            content: JSON.stringify(payload, null, 2),
          },
        },
      }),
    });
    const created = await parseGistJsonResponse(createRes, "创建私有 Gist 失败");
    return {
      gistId: created.id,
      created: true,
      remotePayload: payload,
    };
  }

  function loadGistConfig(storage) {
    const store = storage || globalThis.localStorage;
    const defaults = {
      token: "",
      gistId: "",
      autoSync: true,
      lastSyncAt: null,
    };
    try {
      if (!store) return defaults;
      const raw = store.getItem(CONFIG_STORAGE_KEY);
      if (!raw) return defaults;
      return { ...defaults, ...JSON.parse(raw) };
    } catch {
      return defaults;
    }
  }

  function saveGistConfig(config, storage) {
    const store = storage || globalThis.localStorage;
    if (!store) return;
    store.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  }

  function clearGistConfig(storage) {
    const store = storage || globalThis.localStorage;
    if (!store) return;
    store.removeItem(CONFIG_STORAGE_KEY);
  }

  window.PROMPT_DOJO_SYNC = {
    SYNC_FILENAME,
    CONFIG_STORAGE_KEY,
    buildSyncPayload,
    mergeSyncState,
    findSyncGistInList,
    pullFromGist,
    pushToGist,
    findOrCreateSyncGist,
    loadGistConfig,
    saveGistConfig,
    clearGistConfig,
  };
})();

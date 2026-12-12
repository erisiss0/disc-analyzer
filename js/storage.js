export const STORAGE_KEY = 'zzz_disc_analyzer_v2';
export const LEGACY_STORAGE_KEY = 'zzz_sunbringer_analyzer_v1';
export const THEME_KEY = 'zzz_sunbringer_theme_v1';
export const LANG_KEY = 'zzz_sunbringer_lang_v1';

export function createDefaultAgentState(agentCfg) {
  const defaultWeapon = agentCfg?.weapons?.find((w) => w.rank === 'S') || agentCfg?.weapons?.[0] || {};
  const firstSet4 = agentCfg?.fourPieceOptions?.[0];
  const defaultSet4 = typeof firstSet4 === 'string' ? firstSet4 : (firstSet4?.setId || '');
  const defaultSet2 = agentCfg?.recommendedTwoPieceId || agentCfg?.twoPieceOptions?.[0]?.setId || (typeof agentCfg?.twoPieceOptions?.[0] === 'string' ? agentCfg.twoPieceOptions[0] : '') || '';
  const agentOptions = {};
  for (const opt of agentCfg?.agentOptions || []) {
    agentOptions[opt.id] = Boolean(opt.defaultEnabled);
  }
  const teammates = {};
  for (const tm of agentCfg?.teammates || []) {
    const subOptions = {};
    for (const sub of tm.subOptions || []) {
      subOptions[sub.id] = Boolean(sub.defaultEnabled);
    }
    teammates[tm.id] = {
      enabled: Boolean(tm.defaultEnabled),
      subOptions,
    };
  }
  return {
    options: {
      weaponId: defaultWeapon.id || '',
      refinement: 1,
      set4Id: defaultSet4,
      set2Id: defaultSet2,
      agentOptions,
      teammates,
    },
    equippedIds: {},
  };
}

function stripEquippedField(disc) {
  if (!disc || typeof disc !== 'object') return disc;
  const { equipped: _ignored, ...rest } = disc;
  return rest;
}

export function migrateV1ToV2(v1Payload) {
  const rawDiscs = Array.isArray(v1Payload?.discs) ? v1Payload.discs : [];
  const equippedIds = {};
  const discs = rawDiscs.map((d) => {
    if (d && d.equipped === true && d.slot >= 1 && d.slot <= 6 && d.id) {
      equippedIds[String(d.slot)] = d.id;
    }
    return stripEquippedField(d);
  });

  const v1Opts = v1Payload?.options || {};
  const sunbringerOptions = {
    weaponId: v1Opts.weaponId || '14160',
    refinement: Number(v1Opts.refinement) || 1,
    set4Id: v1Opts.set4Id || '34400',
    set2Id: v1Opts.set2Id || '31000',
    teammates: {
      robin: {
        enabled: v1Opts.hasRobin !== undefined ? Boolean(v1Opts.hasRobin) : true,
        subOptions: {
          signature: Boolean(v1Opts.robinSig),
          m1: Boolean(v1Opts.robinM1),
        },
      },
    },
  };

  return {
    version: 2,
    activeAgentId: '1601-sunbringer',
    inventoryFilterMode: 'all',
    discs,
    agentStates: {
      '1601-sunbringer': {
        options: sunbringerOptions,
        equippedIds,
      },
    },
  };
}

export function normalizeStateWithRegistry(state, registry, agentConfigs) {
  const agents = registry?.agents || [];
  const defaultAgentId = registry?.defaultAgentId || agents[0]?.id || '1601-sunbringer';
  const activeAgentId = agents.some((a) => a.id === state?.activeAgentId)
    ? state.activeAgentId
    : defaultAgentId;

  const agentStates = {};
  for (const entry of agents) {
    const cfg = agentConfigs?.[entry.id];
    const defaults = createDefaultAgentState(cfg);
    const existing = state?.agentStates?.[entry.id];
    if (existing) {
      const mergedAgentOptions = {
        ...(defaults.options.agentOptions || {}),
        ...(existing.options?.agentOptions || {}),
      };
      for (const opt of cfg?.agentOptions || []) {
        if (mergedAgentOptions[opt.id] && Array.isArray(opt.requires)) {
          for (const reqId of opt.requires) {
            if (Object.prototype.hasOwnProperty.call(mergedAgentOptions, reqId)) {
              mergedAgentOptions[reqId] = true;
            }
          }
        }
      }
      const mergedTeammates = { ...(defaults.options.teammates || {}) };
      for (const [tmId, tmVal] of Object.entries(existing.options?.teammates || {})) {
        if (mergedTeammates[tmId] && tmVal && typeof tmVal === 'object') {
          mergedTeammates[tmId] = {
            ...mergedTeammates[tmId],
            ...tmVal,
            subOptions: {
              ...(mergedTeammates[tmId].subOptions || {}),
              ...(tmVal.subOptions || {}),
            },
          };
        } else {
          mergedTeammates[tmId] = tmVal;
        }
      }
      agentStates[entry.id] = {
        options: {
          ...defaults.options,
          ...(existing.options || {}),
          agentOptions: mergedAgentOptions,
          teammates: mergedTeammates,
        },
        equippedIds: { ...(existing.equippedIds || {}) },
      };
    } else {
      agentStates[entry.id] = defaults;
    }
  }

  return {
    version: 2,
    activeAgentId,
    inventoryFilterMode: state?.inventoryFilterMode === 'relevant' ? 'relevant' : 'all',
    discs: Array.isArray(state?.discs) ? state.discs.map(stripEquippedField) : [],
    agentStates,
  };
}

export function loadState(registry, agentConfigs) {
  try {
    const rawV2 = localStorage.getItem(STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (parsed && typeof parsed === 'object') {
        return normalizeStateWithRegistry(parsed, registry, agentConfigs);
      }
    }
    const rawV1 = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1);
      if (parsedV1 && typeof parsedV1 === 'object') {
        const migrated = migrateV1ToV2(parsedV1);
        return normalizeStateWithRegistry(migrated, registry, agentConfigs);
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return normalizeStateWithRegistry({ version: 2, discs: [], agentStates: {} }, registry, agentConfigs);
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function exportBackupJson(state) {
  return JSON.stringify(
    {
      version: 2,
      exportedAt: new Date().toISOString(),
      activeAgentId: state.activeAgentId,
      inventoryFilterMode: state.inventoryFilterMode || 'all',
      discs: state.discs || [],
      agentStates: state.agentStates || {},
    },
    null,
    2
  );
}

export function parseBackupJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (Array.isArray(parsed)) {
    return {
      version: 2,
      activeAgentId: '1601-sunbringer',
      inventoryFilterMode: 'all',
      discs: parsed.map(stripEquippedField),
      agentStates: {},
    };
  }
  if (parsed && typeof parsed === 'object') {
    if (parsed.version === 2 && parsed.agentStates) {
      return {
        version: 2,
        activeAgentId: parsed.activeAgentId || '1601-sunbringer',
        inventoryFilterMode: parsed.inventoryFilterMode === 'relevant' ? 'relevant' : 'all',
        discs: Array.isArray(parsed.discs) ? parsed.discs.map(stripEquippedField) : [],
        agentStates: parsed.agentStates,
      };
    }
    if (Array.isArray(parsed.discs)) {
      return migrateV1ToV2(parsed);
    }
  }
  throw new Error('INVALID_BACKUP_FORMAT');
}

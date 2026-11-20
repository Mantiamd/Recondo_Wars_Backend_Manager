import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { INSTRUCTION_TYPES, SETTINGS_SECTIONS } from '../src/shared/rw2/contract'
import { INSTRUCTION_SYSTEMS, REGISTRY, SECTION_SYSTEMS, systemFor } from '../src/shared/rw2/registry'
import { buildRegistry, type ModSource } from '../src/shared/rw2/registrySource'

describe('reading the mod source', () => {
  const source: ModSource = {
    config: `
#define RW_SHARED class IntelChance: Edit { property = RW_PROP(IntelChance); displayName = "Intel chance"; tooltip = "Percent."; };
class CfgPatches {};
class CfgVehicles {
    class RW_Core_Camp: Module_F {
        displayName = "Camp";
        category = "RW_Objectives";
        function = "RW_fnc_moduleCamp";
        class Attributes: AttributesBase {
            RW_A_NUM(SentryMin,Minimum sentries,"At least 1.",2)
            class SpawnMode: Combo {
                property = RW_PROP(SpawnMode);
                displayName = "Spawn mode";
                tooltip = "Trigger or ""timer"".";
                class Values { class Trigger { name = "Trigger"; value = "trigger"; }; };
            };
            class ModuleDescription: ModuleDescription {};
        };
        class ModuleDescription: ModuleDescription { description = "Spawns a camp."; };
    };
    class RW_Core_Weather: Module_F {
        displayName = "Weather";
        category = "RW_Core";
        function = "RW_fnc_moduleWeather";
    };
};`,
    functions: {
      'fn_initCamp.sqf': '["camp", RW_fnc_cpInstruction] call RW_fnc_registerInstruction;',
      'fn_cpInstruction.sqf': `/*
    Import handler for "camp". Requires "id" and "grid".
*/
private _id = _instruction getOrDefault ["id", ""];
private _grid = _instruction getOrDefault ["grid", ""];
private _settings = [_instruction, _id] call RW_fnc_cpParseSettings;`,
      'fn_moduleCamp.sqf': 'private _settings = [_logic, _id] call RW_fnc_cpParseSettings;',
      'fn_cpParseSettings.sqf': `
private _sides = ["east", "west"];
// [key, Eden variable, default, allowed values]
private _spec = [
    ["debug", "Debug", false],
    ["spawnMode", "SpawnMode", "trigger", ["trigger", "timer"]],
    ["sentrySide", "SentrySide", "east", _sides],
    ["sentryClassnames", "SentryClassnames", ["O_a", "O_b"]], // a comment, with [brackets]
    ["sentryMin", "SentryMin", 2],
    ["range", "Range", _range max 10]
];
private _settings = [_source, _spec, _label] call RW_fnc_readSettings;
_settings merge ([_source, _label, 10, ["O_a"]] call RW_fnc_intelDropSettings);
private _composition = _source getOrDefault ["composition", []];`,
      'fn_intelDropSettings.sqf': `
params ["_source", ["_label", "", [""]], ["_chanceDefault", 0, [0]], ["_carriersDefault", [], [[]]], ["_itemsDefault", ["map"], [[]]]];
private _spec = [
    ["intelChance", "IntelChance", _chanceDefault],
    ["intelCarriers", "IntelCarriers", _carriersDefault],
    ["intelItems", "IntelItems", _itemsDefault]
];
[_source, _spec, _label] call RW_fnc_readSettings`,
      'fn_moduleWeather.sqf': `/* One per mission. */
private _import = ["weather"] call RW_fnc_getSettings;
private _settings = [_logic] call RW_fnc_wxParseSettings;`,
      'fn_wxParseSettings.sqf': 'private _spec = [["defaultWeather", "DefaultWeather", "clear"]];',
      'fn_moduleRadio.sqf': 'if !(["radio", "Radio"] call RW_fnc_claimId) exitWith { true };'
    }
  }
  const registry = buildRegistry(source)

  it('finds each instruction type and settings section', () => {
    expect(registry.systems.map((s) => [s.kind, s.id, s.label, s.category, s.module])).toEqual([
      ['instruction', 'camp', 'Camp', 'Objectives', 'RW_Core_Camp'],
      ['section', 'weather', 'Weather', 'Core', 'RW_Core_Weather']
    ])
    expect(registry.fixedResultIds).toEqual(['radio'])
  })

  it('reads each setting with its type, default, allowed values and the module\'s own wording', () => {
    const camp = registry.systems[0]!
    expect(camp).toMatchObject({ description: 'Spawns a camp.', importNotes: 'Import handler for "camp". Requires "id" and "grid".', fields: ['composition', 'grid', 'id'] })
    expect(camp.settings).toEqual([
      { key: 'debug', eden: 'Debug', type: 'bool', default: false, label: '', help: '' },
      { key: 'spawnMode', eden: 'SpawnMode', type: 'text', default: 'trigger', allowed: ['trigger', 'timer'], label: 'Spawn mode', help: 'Trigger or "timer".' },
      { key: 'sentrySide', eden: 'SentrySide', type: 'text', default: 'east', allowed: ['east', 'west'], label: '', help: '' },
      { key: 'sentryClassnames', eden: 'SentryClassnames', type: 'list', default: ['O_a', 'O_b'], label: '', help: '' },
      { key: 'sentryMin', eden: 'SentryMin', type: 'number', default: 2, label: 'Minimum sentries', help: 'At least 1.' },
      { key: 'range', eden: 'Range', type: 'unknown', default: '(computed) _range max 10', label: '', help: '' },
      // A shared group shows the defaults this system passes to it, and the group's own where it passes none.
      { key: 'intelChance', eden: 'IntelChance', type: 'number', default: 10, group: 'intelDropSettings', label: 'Intel chance', help: 'Percent.' },
      { key: 'intelCarriers', eden: 'IntelCarriers', type: 'list', default: ['O_a'], group: 'intelDropSettings', label: '', help: '' },
      { key: 'intelItems', eden: 'IntelItems', type: 'list', default: ['map'], group: 'intelDropSettings', label: '', help: '' }
    ])
  })
})

describe('the stored registry', () => {
  it('is what the import reader accepts', () => {
    expect(INSTRUCTION_TYPES).toEqual(INSTRUCTION_SYSTEMS.map((s) => s.id))
    expect(SETTINGS_SECTIONS).toEqual(SECTION_SYSTEMS.map((s) => s.id))
    expect(INSTRUCTION_TYPES.length).toBeGreaterThanOrEqual(40)
    expect(systemFor('instruction', 'camp')?.settings.find((s) => s.key === 'sentryClassnames')?.type).toBe('list')
  })

  it('has a readable default for every setting', () => {
    const computed = REGISTRY.systems.flatMap((s) => s.settings.filter((x) => x.type === 'unknown').map((x) => `${s.id}.${x.key}`))
    expect(computed).toEqual([])
  })
})

// The mod's own source, read-only. Point RW2_PATH elsewhere if the mod isn't next to this project.
const rw2 = process.env.RW2_PATH ?? fileURLToPath(new URL('../../RW_2/', import.meta.url))
const core = join(rw2, 'addons', 'rw_core')

describe.skipIf(!existsSync(core))('RW_2 source', () => {
  it('matches the stored registry (run `npm run registry` after the mod changes)', async () => {
    const functions: Record<string, string> = {}
    for (const name of readdirSync(join(core, 'functions'))) {
      if (name.endsWith('.sqf')) functions[name] = readFileSync(join(core, 'functions', name), 'utf8')
    }
    const registry = buildRegistry({ functions, config: readFileSync(join(core, 'config.cpp'), 'utf8') })
    await expect(`${JSON.stringify(registry, null, 2)}\n`).toMatchFileSnapshot('../src/shared/rw2/registry.json')
  })
})

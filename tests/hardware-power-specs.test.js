import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  lookupCpuPowerSpec,
  lookupGpuPowerProfile,
  normalizeGpuPciId,
} from '../src/shared/hardware-power-specs.ts';

test('maps full PCI subsystem IDs without depending on the driver name or instance path', () => {
  const detected = 'pci\\ven_1002&dev_747e&subsys_24131458&rev_c8\\6&100abc&0&00000019';
  assert.equal(normalizeGpuPciId(detected), 'PCI\\VEN_1002&DEV_747E&SUBSYS_24131458');
  const gaming = lookupGpuPowerProfile(detected);
  assert.equal(gaming?.sku, 'GV-R78XTGAMING OC-16GD');
  assert.deepEqual(gaming.manufacturer.metrics, []);
  assert.equal(gaming.benchmark.watts, 283);

  const reference = lookupGpuPowerProfile('PCI\\VEN_1002&DEV_747E&SUBSYS_0E371002');
  assert.deepEqual(reference?.manufacturer.metrics, [{ kind: 'typicalBoard', watts: 263 }]);

  const sapphire = lookupGpuPowerProfile('PCI\\VEN_1002&DEV_747E&SUBSYS_D4751DA2');
  assert.deepEqual(sapphire?.manufacturer.metrics, [{ kind: 'board', watts: 288 }]);
});

test('keeps ambiguous GPU IDs away from the catalog variants', () => {
  assert.equal(lookupGpuPowerProfile('PCI\\VEN_1002&DEV_747E'), undefined);
  assert.equal(lookupGpuPowerProfile('PCI\\VEN_1002&DEV_747E&SUBSYS_24141458'), undefined);
  assert.equal(lookupGpuPowerProfile('PCI\\VEN_1002&DEV_747E&SUBSYS_475D1DA2'), undefined);
  assert.equal(lookupGpuPowerProfile('PCI\\VEN_1002&DEV_7470&SUBSYS_24131458'), undefined);
  assert.equal(lookupGpuPowerProfile('PCI\\VEN_1002&DEV_747E&SUBSYS_241314581'), undefined);
  assert.equal(normalizeGpuPciId('SWD\\DISPLAY'), null);
});

test('uses the complete processor model token including suffixes', () => {
  assert.deepEqual(lookupCpuPowerSpec('12th Gen Intel(R) Core(TM) i3-12100')?.metrics,
    [{ kind: 'base', watts: 60 }, { kind: 'turbo', watts: 89 }]);
  assert.equal(lookupCpuPowerSpec('12th Gen Intel(R) Core(TM) i3-12100F')?.metrics[0]?.watts, 58);
  assert.equal(lookupCpuPowerSpec('Intel(R) Core(TM) i5-14600KF'), undefined);
  assert.deepEqual(lookupCpuPowerSpec('AMD Ryzen 7 7800X3D 8-Core Processor')?.metrics,
    [{ kind: 'tdp', watts: 120 }]);
});

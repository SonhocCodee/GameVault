import type { HardwareMachineProfile } from './types.ts';

export interface HardwareProfileGroup {
  profile: HardwareMachineProfile;
  sourceKeys: string[];
}

function normalized(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function machineName(profile: HardwareMachineProfile): string {
  const name = normalized(profile.machineName || '');
  return name === 'pc' ? '' : name;
}

function isLegacyKey(key: string): boolean {
  return key === 'legacy-default' || /^(?:hw|pc)-/.test(key);
}

function priority(profile: HardwareMachineProfile): number {
  if (!isLegacyKey(profile.machineKey)) return 4;
  if (machineName(profile)) return 3;
  return profile.machineKey.startsWith('hw-') ? 2 : 1;
}

function timestamp(value: string | undefined): string {
  return (value || '').replace(' ', 'T');
}

/** Reconcile old installation/spec aliases without combining distinct device IDs. */
export function reconcileHardwareProfiles(profiles: HardwareMachineProfile[]): HardwareProfileGroup[] {
  const buckets = new Map<string, HardwareMachineProfile[]>();
  for (const profile of profiles) {
    const signature = profile.cpu || profile.gpu || profile.ramGb
      ? JSON.stringify([normalized(profile.cpu), normalized(profile.gpu), profile.ramGb])
      : `empty:${profile.machineKey}`;
    const bucket = buckets.get(signature) || [];
    bucket.push(profile);
    buckets.set(signature, bucket);
  }

  const result: HardwareProfileGroup[] = [];
  for (const bucket of buckets.values()) {
    const groups = bucket.filter(profile => !isLegacyKey(profile.machineKey)).map(profile => [profile]);
    const namedAliases = new Map<string, HardwareMachineProfile[]>();
    const genericAliases: HardwareMachineProfile[] = [];
    for (const profile of bucket) {
      if (!isLegacyKey(profile.machineKey)) continue;
      const name = machineName(profile);
      if (!name) {
        genericAliases.push(profile);
      } else {
        const aliases = namedAliases.get(name) || [];
        aliases.push(profile);
        namedAliases.set(name, aliases);
      }
    }

    for (const [name, aliases] of namedAliases) {
      const matches = groups.filter(group => machineName(group[0]) === name);
      if (matches.length === 1) matches[0].push(...aliases);
      else if (groups.length === 1 && namedAliases.size === 1 && !machineName(groups[0][0])) {
        groups[0].push(...aliases);
      }
      else groups.push(aliases);
    }
    if (genericAliases.length) {
      if (groups.length === 1) groups[0].push(...genericAliases);
      else groups.push(genericAliases);
    }

    for (const group of groups) {
      group.sort((a, b) => priority(b) - priority(a)
        || timestamp(b.lastSeenAt).localeCompare(timestamp(a.lastSeenAt))
        || a.machineKey.localeCompare(b.machineKey));
      const first = [...group].filter(profile => profile.firstSeenAt)
        .sort((a, b) => timestamp(a.firstSeenAt).localeCompare(timestamp(b.firstSeenAt)))[0];
      const latest = [...group].filter(profile => profile.lastSeenAt)
        .sort((a, b) => timestamp(b.lastSeenAt).localeCompare(timestamp(a.lastSeenAt)))[0];
      result.push({
        profile: {
          ...group[0],
          machineName: machineName(group[0])
            ? group[0].machineName
            : group.find(profile => machineName(profile))?.machineName || group[0].machineName,
          firstSeenAt: first?.firstSeenAt || '',
          lastSeenAt: latest?.lastSeenAt || '',
        },
        sourceKeys: group.map(profile => profile.machineKey),
      });
    }
  }
  return result.sort((a, b) => timestamp(b.profile.lastSeenAt).localeCompare(timestamp(a.profile.lastSeenAt))
    || a.profile.machineKey.localeCompare(b.profile.machineKey));
}

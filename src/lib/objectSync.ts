/** Suffix of the name of the `state` object: `<name of the entity> STATE` */
const STATE_NAME_SUFFIX = ' STATE';

/** Roles of the read-only `state_boolean` object of a binary_sensor, by its `device_class` */
const BINARY_SENSOR_ROLES: Record<string, string> = {
    door: 'sensor.door',
    garage_door: 'sensor.door',
    window: 'sensor.window',
    motion: 'sensor.motion',
    occupancy: 'sensor.motion',
    presence: 'sensor.motion',
    moisture: 'sensor.alarm.flood',
    smoke: 'sensor.alarm.fire',
};

/** The name of an entity in Home Assistant, as the adapter uses it in the names of the objects */
export function getHassName(entity: { name?: string; entity_id: string; attributes?: Record<string, any> }): string {
    return entity.name || entity.attributes?.friendly_name || entity.entity_id;
}

/**
 * Value of the `state_boolean` object: true if the entity is `on`, null if Home Assistant does not
 * know its state (`unavailable`, `unknown`), otherwise false.
 */
export function toBooleanState(state: ioBroker.StateValue | undefined): boolean | null {
    if (state === null || state === undefined || state === 'unavailable' || state === 'unknown') {
        return null;
    }
    return state === 'on';
}

/**
 * Says whether an entity of the domain gets a `state_boolean` object and how it can be used:
 * - `switch`: the domain has the services `turn_on` and `turn_off`, so the object switches the entity
 * - `sensor`: a binary_sensor, whose state is on/off, but cannot be switched
 * - `null`: no `state_boolean` object, the state of the entity is not on/off
 */
export function getBooleanStateKind(
    domain: string,
    services: Record<string, Record<string, unknown> | undefined>,
): 'switch' | 'sensor' | null {
    const domainServices = services[domain];
    if (domainServices?.turn_on && domainServices.turn_off) {
        return 'switch';
    }
    if (domain === 'binary_sensor') {
        return 'sensor';
    }
    return null;
}

/** Role of the read-only `state_boolean` object of a binary_sensor */
export function getBinarySensorRole(deviceClass: unknown): string {
    return (typeof deviceClass === 'string' && BINARY_SENSOR_ROLES[deviceClass]) || 'indicator';
}

/**
 * The name of the entity that an older adapter version used for the objects of the entity, derived
 * from the name of its `state` object. Older versions did not store it in `native.hassName`.
 * Undefined if the name of the `state` object was changed in ioBroker.
 */
export function getLegacyHassName(stateObj: ioBroker.Object | null | undefined): string | undefined {
    const name = stateObj?.common?.name;
    if (typeof name === 'string' && name.endsWith(STATE_NAME_SUFFIX) && name.length > STATE_NAME_SUFFIX.length) {
        return name.substring(0, name.length - STATE_NAME_SUFFIX.length);
    }
    return undefined;
}

/**
 * Returns the new name of an existing object if its entity was renamed in Home Assistant, or
 * undefined if the name stays. A name changed in ioBroker is kept: the adapter replaces only a
 * name that it gave the object itself.
 *
 * @param newObj the object as derived from Home Assistant, with the name of the entity in native.hassName
 * @param oldObj the existing object
 * @param legacyHassName for an object written by an older version: see getLegacyHassName
 */
export function getUpdatedName(
    newObj: ioBroker.ChannelObject | ioBroker.StateObject,
    oldObj: ioBroker.Object,
    legacyHassName?: string,
): string | undefined {
    const hassName = newObj.native?.hassName;
    const newName = newObj.common.name;
    const oldName = oldObj.common?.name;
    if (
        typeof hassName !== 'string' ||
        typeof newName !== 'string' ||
        typeof oldName !== 'string' ||
        oldName === newName ||
        !newName.startsWith(hassName)
    ) {
        return undefined;
    }

    // The part that the adapter appends to the name of the entity, e.g. " STATE" or " battery level"
    const suffix = newName.substring(hassName.length);
    const oldHassName = oldObj.native?.hassName;
    let givenByAdapter: boolean;
    if (typeof oldHassName === 'string') {
        givenByAdapter = oldName === oldHassName + suffix;
    } else {
        // Written by an older version. It named attributes that appeared after the
        // synchronization without the name of the entity.
        givenByAdapter =
            (legacyHassName !== undefined && oldName === legacyHassName + suffix) ||
            (!!suffix && oldName === suffix.trimStart());
    }

    return givenByAdapter ? newName : undefined;
}

/**
 * Applies the data derived from Home Assistant to an existing object, keeping everything set in
 * ioBroker (custom settings, names changed by the user, ...). Returns true if oldObj was changed.
 *
 * @param newObj the object as derived from Home Assistant
 * @param oldObj the existing object, changed in place
 * @param legacyHassName for an object written by an older version: see getLegacyHassName
 */
export function applyHassObject(
    newObj: ioBroker.ChannelObject | ioBroker.StateObject,
    oldObj: ioBroker.Object,
    legacyHassName?: string,
): boolean {
    let changed = false;

    // Before native is replaced: the old native.hassName tells whether the name was changed in ioBroker
    const name = getUpdatedName(newObj, oldObj, legacyHassName);
    if (name !== undefined) {
        oldObj.common.name = name;
        changed = true;
    }

    // The adapter decides what is writable (e.g. `state_boolean` of a binary_sensor), and the role follows
    if (newObj.type === 'state' && oldObj.type === 'state' && newObj.common.write !== oldObj.common.write) {
        oldObj.common.write = newObj.common.write;
        oldObj.common.role = newObj.common.role;
        changed = true;
    }

    if (JSON.stringify(newObj.native) !== JSON.stringify(oldObj.native)) {
        oldObj.native = newObj.native;
        changed = true;
    }

    return changed;
}

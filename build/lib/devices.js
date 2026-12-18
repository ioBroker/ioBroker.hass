"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildDeviceMaps = buildDeviceMaps;
exports.getDeviceKey = getDeviceKey;
exports.getEntityChannelId = getEntityChannelId;
exports.getMisplacedEntityObjectIds = getMisplacedEntityObjectIds;
/**
 * Evaluates the answers of `config/entity_registry/list` and `config/device_registry/list`.
 * The name of a device is the name given by the user in Home Assistant, otherwise the name of the
 * integration, otherwise the device_id.
 */
function buildDeviceMaps(entityRegistry, deviceRegistry) {
    const entityDevices = new Map();
    const devices = new Map();
    if (Array.isArray(deviceRegistry)) {
        for (const device of deviceRegistry) {
            if (!device || typeof device.id !== 'string' || !device.id) {
                continue;
            }
            const hassDevice = { name: device.name_by_user || device.name || device.id };
            if (typeof device.manufacturer === 'string' && device.manufacturer) {
                hassDevice.manufacturer = device.manufacturer;
            }
            if (typeof device.model === 'string' && device.model) {
                hassDevice.model = device.model;
            }
            devices.set(device.id, hassDevice);
        }
    }
    if (Array.isArray(entityRegistry)) {
        for (const entity of entityRegistry) {
            if (entity &&
                typeof entity.entity_id === 'string' &&
                typeof entity.device_id === 'string' &&
                entity.device_id) {
                entityDevices.set(entity.entity_id, entity.device_id);
            }
        }
    }
    return { entityDevices, devices };
}
/** The key of a device in the object ID: entities.<deviceKey> */
function getDeviceKey(deviceId, forbiddenChars) {
    return deviceId.replace(forbiddenChars, '_');
}
/**
 * The ID of the channel of an entity: `<namespace>.entities.<entity_id>`, or, if the entity belongs
 * to a device, `<namespace>.entities.<deviceKey>.<entity_id with "." replaced by "_">`.
 */
function getEntityChannelId(namespace, entityId, deviceId, forbiddenChars) {
    if (!deviceId) {
        return `${namespace}.entities.${entityId}`;
    }
    return `${namespace}.entities.${getDeviceKey(deviceId, forbiddenChars)}.${entityId.replace(/\./g, '_')}`;
}
/**
 * Finds the objects under entities.* that are not where the current setting of groupByDevice puts
 * them (the option was switched, or an entity was assigned to another device): objects of an entity
 * outside of its channel, and device objects without entities. The objects of an entity are kept as a
 * whole if one of them has custom settings (e.g. history), so no state loses its channel.
 *
 * @param namespace e.g. hass.0
 * @param existing the objects of the instance
 * @param getChannelId returns the ID of the channel of an entity with the current setting
 * @param expectedDeviceIds the device_ids that keep their device object
 * @param hasCustomConfig true if the object holds custom settings
 * @returns the IDs to delete (states before their channel), and the entity_ids that are kept
 */
function getMisplacedEntityObjectIds(namespace, existing, getChannelId, expectedDeviceIds, hasCustomConfig) {
    const prefix = `${namespace}.entities.`;
    const byEntity = new Map();
    const deviceObjectIds = [];
    for (const id of Object.keys(existing)) {
        if (!id.startsWith(prefix)) {
            continue;
        }
        const obj = existing[id];
        const entityId = obj?.native?.entity_id;
        if (typeof entityId === 'string' && entityId) {
            const channelId = getChannelId(entityId);
            if (id !== channelId && !id.startsWith(`${channelId}.`)) {
                const ids = byEntity.get(entityId);
                if (ids) {
                    ids.push(id);
                }
                else {
                    byEntity.set(entityId, [id]);
                }
            }
        }
        else if (obj?.type === 'device' &&
            typeof obj.native?.device_id === 'string' &&
            !expectedDeviceIds.has(obj.native.device_id)) {
            deviceObjectIds.push(id);
        }
    }
    const ids = new Set();
    const keptEntityIds = [];
    for (const [entityId, entityObjectIds] of byEntity) {
        if (entityObjectIds.some(id => hasCustomConfig(existing[id]))) {
            keptEntityIds.push(entityId);
        }
        else {
            entityObjectIds.forEach(id => ids.add(id));
        }
    }
    for (const id of deviceObjectIds) {
        // Keep a device that still holds kept objects or objects that are not handled here
        const childPrefix = `${id}.`;
        if (!hasCustomConfig(existing[id]) &&
            Object.keys(existing).every(childId => !childId.startsWith(childPrefix) || ids.has(childId))) {
            ids.add(id);
        }
    }
    // Delete the states first (longest IDs), then the channels and devices
    return { ids: [...ids].sort((a, b) => b.length - a.length), keptEntityIds };
}
//# sourceMappingURL=devices.js.map
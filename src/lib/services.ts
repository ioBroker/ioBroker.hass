/** Description of a service as `get_services` of Home Assistant returns it */
export interface HassServiceDescription {
    name?: string;
    description?: string;
    fields?: Record<string, any>;
    /** Set if the service is called for entities, devices or areas */
    target?: Record<string, any>;
    /** Set if the service can return data: `optional: false` if it is called only for its data */
    response?: { optional?: boolean };
}

export type HassServiceDescriptions = Record<string, Record<string, HassServiceDescription> | undefined>;

/** Data and target of a service call, derived from the value written to a service object */
export interface ServiceCall {
    data: Record<string, any>;
    target?: Record<string, any>;
}

/** First part of the ids of the service objects, after the instance prefix */
export const SERVICES_FOLDER = 'services';

/** Characters allowed in a part of an object id derived from a domain or service name */
function toIdPart(name: string): string {
    return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

/**
 * Builds a service call from the value written to a service object:
 * - a JSON object: its keys are the service data, except `target` (e.g. `{"device_id": "..."}`), which
 *   is the target of the call. `entity_id`, `device_id` and `area_id` may also be part of the data.
 * - another value: if the service has exactly one field, the value is this field, otherwise the
 *   service is called without data (e.g. `true` for `homeassistant.restart`)
 */
export function buildServiceCall(
    val: ioBroker.StateValue | undefined,
    fields: Record<string, any> | undefined,
): ServiceCall | { error: string } {
    if (typeof val === 'string') {
        const text = val.trim();
        if (text.startsWith('{') && text.endsWith('}')) {
            let parsed: unknown;
            try {
                parsed = JSON.parse(text);
            } catch (err) {
                return { error: `no valid JSON: ${(err as Error).message}` };
            }
            const data = { ...(parsed as Record<string, any>) };
            const target = data.target;
            delete data.target;
            if (target !== undefined && (typeof target !== 'object' || target === null || Array.isArray(target))) {
                return { error: '"target" must be an object, e.g. {"entity_id": "light.kitchen"}' };
            }
            return target ? { data, target } : { data };
        }
        val = text;
    }

    const fieldNames = Object.keys(fields || {}).filter(name => name !== 'entity_id');
    if (fieldNames.length === 1 && val !== null && val !== undefined && val !== '') {
        return { data: { [fieldNames[0]]: val } };
    }
    return { data: {} };
}

/**
 * The objects for all services of Home Assistant: the folder `services`, a channel per domain and a
 * state per service. Services for which isExcluded returns true are skipped, and so is a domain
 * without services.
 *
 * @param namespace the instance, e.g. `hass.0`
 * @param services the result of `get_services`
 * @param isExcluded called with the id of each service object
 */
export function getServiceObjects(
    namespace: string,
    services: HassServiceDescriptions,
    isExcluded: (id: string) => boolean = () => false,
): (ioBroker.FolderObject | ioBroker.ChannelObject | ioBroker.StateObject)[] {
    const objs: (ioBroker.FolderObject | ioBroker.ChannelObject | ioBroker.StateObject)[] = [];
    const folderId = `${namespace}.${SERVICES_FOLDER}`;

    for (const domain of Object.keys(services).sort()) {
        const domainServices = services[domain];
        if (!domainServices) {
            continue;
        }
        const channelId = `${folderId}.${toIdPart(domain)}`;
        const states: ioBroker.StateObject[] = [];
        for (const service of Object.keys(domainServices).sort()) {
            const description = domainServices[service] || {};
            const id = `${channelId}.${toIdPart(service)}`;
            if (isExcluded(id)) {
                continue;
            }
            const native: Record<string, any> = { domain, service, fields: description.fields || {} };
            if (description.target) {
                native.target = description.target;
            }
            if (description.response) {
                native.response = description.response;
            }
            const common: ioBroker.StateCommon = {
                name: description.name || `${domain}.${service}`,
                type: 'mixed',
                role: 'state',
                read: true,
                write: true,
            };
            if (description.description) {
                common.desc = description.description;
            }
            states.push({ _id: id, type: 'state', common, native });
        }
        if (states.length) {
            objs.push({ _id: channelId, type: 'channel', common: { name: domain }, native: { domain } }, ...states);
        }
    }

    if (objs.length) {
        objs.unshift({ _id: folderId, type: 'folder', common: { name: 'Services' }, native: {} });
    }
    return objs;
}

/**
 * The existing service objects to delete, children before their parents.
 *
 * @param namespace the instance, e.g. `hass.0`
 * @param existing the existing objects under `services` (including the folder)
 * @param expected the ids of the service objects of this synchronization
 * @param reportedDomains the domains that Home Assistant reported in this synchronization, or null if
 *        the service objects are disabled (then all are deleted). Objects of domains that were not
 *        reported are kept: Home Assistant may still be starting.
 * @param keep returns true for objects that must be kept anyway (e.g. with custom settings)
 */
export function getObsoleteServiceObjectIds(
    namespace: string,
    existing: Record<string, ioBroker.Object>,
    expected: Set<string>,
    reportedDomains: Set<string> | null,
    keep: (obj: ioBroker.Object) => boolean,
): string[] {
    const prefix = `${namespace}.${SERVICES_FOLDER}`;
    const kept = new Set<string>();
    const candidates: string[] = [];

    for (const id of Object.keys(existing)) {
        if (id !== prefix && !id.startsWith(`${prefix}.`)) {
            continue;
        }
        const domain = id.substring(prefix.length + 1).split('.')[0];
        if (
            expected.has(id) ||
            (reportedDomains && domain && !reportedDomains.has(domain)) ||
            (reportedDomains && id === prefix && expected.size) ||
            keep(existing[id])
        ) {
            kept.add(id);
        } else {
            candidates.push(id);
        }
    }

    // A parent stays as long as one of its children stays
    const keptParents = new Set<string>();
    for (const id of kept) {
        const parts = id.split('.');
        for (let i = parts.length - 1; i > 0; i--) {
            keptParents.add(parts.slice(0, i).join('.'));
        }
    }

    return candidates.filter(id => !keptParents.has(id)).sort((a, b) => b.length - a.length);
}

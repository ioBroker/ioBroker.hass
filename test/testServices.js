const { expect } = require('chai');
const { buildServiceCall, getObsoleteServiceObjectIds, getServiceObjects } = require('../build/lib/services');
const { buildExcludeFilter, isObjectPathExcluded } = require('../build/lib/entityFilter');

describe('services.buildServiceCall', () => {
    it('uses the keys of a JSON object as data and "target" as target', () => {
        expect(
            buildServiceCall('{"segments": "1", "repeats": "1", "target": {"device_id": "5e84"}}', {
                segments: {},
                repeats: {},
            }),
        ).to.deep.equal({ data: { segments: '1', repeats: '1' }, target: { device_id: '5e84' } });
    });

    it('keeps entity_id in the data', () => {
        expect(buildServiceCall(' {"entity_id": "light.kitchen", "brightness": 100} ', {})).to.deep.equal({
            data: { entity_id: 'light.kitchen', brightness: 100 },
        });
    });

    it('rejects invalid JSON and a target that is no object', () => {
        expect(buildServiceCall('{"a": }', {})).to.have.property('error');
        expect(buildServiceCall('{"target": "light.kitchen"}', {})).to.have.property('error');
        expect(buildServiceCall('{"target": ["light.kitchen"]}', {})).to.have.property('error');
    });

    it('uses another value as the only field of the service', () => {
        expect(buildServiceCall(42, { value: {} })).to.deep.equal({ data: { value: 42 } });
        expect(buildServiceCall(' hello ', { message: {}, entity_id: {} })).to.deep.equal({
            data: { message: 'hello' },
        });
    });

    it('calls without data if the service has no or several fields', () => {
        expect(buildServiceCall(true, {})).to.deep.equal({ data: {} });
        expect(buildServiceCall(true, undefined)).to.deep.equal({ data: {} });
        expect(buildServiceCall(true, { message: {}, title: {} })).to.deep.equal({ data: {} });
        expect(buildServiceCall('', { value: {} })).to.deep.equal({ data: {} });
        expect(buildServiceCall(null, { value: {} })).to.deep.equal({ data: {} });
    });
});

describe('services.getServiceObjects', () => {
    const services = {
        dreame_vacuum: {
            vacuum_clean_segment: {
                name: 'Clean segment',
                description: 'Cleans the given segments',
                fields: { segments: {}, repeats: {} },
                target: { entity: [{ domain: ['vacuum'] }] },
            },
        },
        weather: { get_forecasts: { name: 'Get forecasts', fields: { type: {} }, response: { optional: false } } },
        empty: {},
    };

    it('creates the folder, a channel per domain and a state per service', () => {
        const objs = getServiceObjects('hass.0', services);
        expect(objs.map(o => `${o.type} ${o._id}`)).to.deep.equal([
            'folder hass.0.services',
            'channel hass.0.services.dreame_vacuum',
            'state hass.0.services.dreame_vacuum.vacuum_clean_segment',
            'channel hass.0.services.weather',
            'state hass.0.services.weather.get_forecasts',
        ]);
        const clean = objs[2];
        expect(clean.common).to.include({ name: 'Clean segment', desc: 'Cleans the given segments', write: true });
        expect(clean.native).to.deep.equal({
            domain: 'dreame_vacuum',
            service: 'vacuum_clean_segment',
            fields: { segments: {}, repeats: {} },
            target: { entity: [{ domain: ['vacuum'] }] },
        });
        expect(objs[4].native.response).to.deep.equal({ optional: false });
    });

    it('skips excluded services and domains without services', () => {
        const objs = getServiceObjects('hass.0', services, id => id.startsWith('hass.0.services.weather.'));
        expect(objs.map(o => o._id)).to.deep.equal([
            'hass.0.services',
            'hass.0.services.dreame_vacuum',
            'hass.0.services.dreame_vacuum.vacuum_clean_segment',
        ]);
        expect(getServiceObjects('hass.0', services, () => true)).to.deep.equal([]);
    });
});

describe('services.getObsoleteServiceObjectIds', () => {
    const obj = (id, type, custom) => ({ _id: id, type, common: { name: id, custom }, native: {} });
    const existing = {
        'hass.0.services': obj('hass.0.services', 'folder'),
        'hass.0.services.light': obj('hass.0.services.light', 'channel'),
        'hass.0.services.light.turn_on': obj('hass.0.services.light.turn_on', 'state'),
        'hass.0.services.light.old_service': obj('hass.0.services.light.old_service', 'state'),
        'hass.0.services.dreame_vacuum': obj('hass.0.services.dreame_vacuum', 'channel'),
        'hass.0.services.dreame_vacuum.vacuum_clean_segment': obj(
            'hass.0.services.dreame_vacuum.vacuum_clean_segment',
            'state',
        ),
    };
    const keep = o => !!o.common.custom;

    it('deletes services that a reported domain does not have anymore', () => {
        const expected = new Set(['hass.0.services', 'hass.0.services.light', 'hass.0.services.light.turn_on']);
        expect(
            getObsoleteServiceObjectIds('hass.0', existing, expected, new Set(['light', 'dreame_vacuum']), keep),
        ).to.deep.equal([
            'hass.0.services.dreame_vacuum.vacuum_clean_segment',
            'hass.0.services.light.old_service',
            'hass.0.services.dreame_vacuum',
        ]);
    });

    it('keeps the objects of domains that were not reported (Home Assistant may still be starting)', () => {
        const expected = new Set(['hass.0.services', 'hass.0.services.light', 'hass.0.services.light.turn_on']);
        expect(getObsoleteServiceObjectIds('hass.0', existing, expected, new Set(['light']), keep)).to.deep.equal([
            'hass.0.services.light.old_service',
        ]);
    });

    it('deletes everything if the service objects are disabled, children first', () => {
        const ids = getObsoleteServiceObjectIds('hass.0', existing, new Set(), null, keep);
        expect(ids).to.have.members(Object.keys(existing));
        expect(ids[ids.length - 1]).to.equal('hass.0.services');
        expect(ids.indexOf('hass.0.services.light.turn_on')).to.be.below(ids.indexOf('hass.0.services.light'));
    });

    it('keeps objects with custom settings and their parents', () => {
        const withCustom = {
            ...existing,
            'hass.0.services.light.turn_on': obj('hass.0.services.light.turn_on', 'state', { 'history.0': {} }),
        };
        const ids = getObsoleteServiceObjectIds('hass.0', withCustom, new Set(), null, keep);
        expect(ids).to.not.include.members([
            'hass.0.services',
            'hass.0.services.light',
            'hass.0.services.light.turn_on',
        ]);
        expect(ids).to.include('hass.0.services.light.old_service');
    });

    it('ignores objects outside of the services folder', () => {
        const other = { 'hass.0.entities.light.kitchen': obj('hass.0.entities.light.kitchen', 'channel') };
        expect(getObsoleteServiceObjectIds('hass.0', other, new Set(), null, keep)).to.deep.equal([]);
    });
});

describe('entityFilter with services patterns', () => {
    it('matches services. patterns against the service objects only', () => {
        const filter = buildExcludeFilter(['services.notify.*', 'hass.0.services.persistent_notification.*'], 'hass.0');
        expect(filter.entityPatterns).to.have.length(0);
        expect(isObjectPathExcluded('services.notify.mobile_app_phone', filter)).to.equal(true);
        expect(isObjectPathExcluded('services.persistent_notification.create', filter)).to.equal(true);
        expect(isObjectPathExcluded('services.light.turn_on', filter)).to.equal(false);
        expect(isObjectPathExcluded('entities.notify.x', filter)).to.equal(false);
    });
});

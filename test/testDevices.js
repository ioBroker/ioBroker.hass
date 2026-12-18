const { expect } = require('chai');
const {
    buildDeviceMaps,
    getDeviceKey,
    getEntityChannelId,
    getMisplacedEntityObjectIds,
} = require('../build/lib/devices');
const { applyHassObject, getNameSuffix } = require('../build/lib/objectSync');

// Same as FORBIDDEN_CHARS of js-controller
const FORBIDDEN_CHARS = /[^._\-/ :!#$%&()+=@^{}|~\p{Ll}\p{Lu}\p{Nd}]+/gu;

describe('devices.getEntityChannelId', () => {
    it('keeps the path entities.<entity_id> without a device (option off)', () => {
        expect(getEntityChannelId('hass.0', 'sensor.kitchen_temperature', undefined, FORBIDDEN_CHARS)).to.equal(
            'hass.0.entities.sensor.kitchen_temperature',
        );
    });

    it('puts the entity below its device and replaces the dot of the entity_id', () => {
        expect(
            getEntityChannelId(
                'hass.0',
                'sensor.kitchen_temperature',
                '5e8440f65355cab29dcced160630662e',
                FORBIDDEN_CHARS,
            ),
        ).to.equal('hass.0.entities.5e8440f65355cab29dcced160630662e.sensor_kitchen_temperature');
    });

    it('replaces forbidden characters in the device key', () => {
        expect(getDeviceKey('ab*c[d]', FORBIDDEN_CHARS)).to.equal('ab_c_d_');
        expect(getEntityChannelId('hass.0', 'light.a', 'x*y', FORBIDDEN_CHARS)).to.equal(
            'hass.0.entities.x_y.light_a',
        );
    });
});

describe('devices.buildDeviceMaps', () => {
    it('maps entities to devices and names the devices', () => {
        const { entityDevices, devices } = buildDeviceMaps(
            [
                { entity_id: 'sensor.plug_power', device_id: 'dev1' },
                { entity_id: 'switch.plug', device_id: 'dev1' },
                { entity_id: 'input_boolean.helper', device_id: null },
                { entity_id: 'zone.home' },
            ],
            [
                { id: 'dev1', name: 'Plug', name_by_user: 'Coffee machine', manufacturer: 'Shelly', model: 'Plus Plug S' },
                { id: 'dev2', name: 'Bulb', name_by_user: null, manufacturer: null, model: null },
                { id: 'dev3', name: null, name_by_user: null },
            ],
        );
        expect([...entityDevices]).to.deep.equal([
            ['sensor.plug_power', 'dev1'],
            ['switch.plug', 'dev1'],
        ]);
        expect(devices.get('dev1')).to.deep.equal({
            name: 'Coffee machine',
            manufacturer: 'Shelly',
            model: 'Plus Plug S',
        });
        expect(devices.get('dev2')).to.deep.equal({ name: 'Bulb' });
        expect(devices.get('dev3')).to.deep.equal({ name: 'dev3' });
    });

    it('accepts missing or invalid answers', () => {
        const { entityDevices, devices } = buildDeviceMaps(undefined, { error: true });
        expect(entityDevices.size).to.equal(0);
        expect(devices.size).to.equal(0);
    });
});

describe('devices.getMisplacedEntityObjectIds', () => {
    const flat = entityId => `hass.0.entities.${entityId}`;
    const grouped = entityId =>
        getEntityChannelId('hass.0', entityId, entityId === 'switch.plug' ? 'dev1' : undefined, FORBIDDEN_CHARS);
    const hasCustom = obj => !!obj?.common?.custom && Object.keys(obj.common.custom).length > 0;
    const obj = (type, native, common = {}) => ({ type, native, common: { name: 'x', ...common } });

    const flatObjects = {
        'hass.0.entities.switch.plug': obj('channel', { entity_id: 'switch.plug' }),
        'hass.0.entities.switch.plug.state': obj('state', { entity_id: 'switch.plug' }),
        'hass.0.entities.zone.home': obj('channel', { entity_id: 'zone.home' }),
        'hass.0.entities.zone.home.state': obj('state', { entity_id: 'zone.home' }),
        'hass.0.info.connection': obj('state', {}),
    };
    const groupedObjects = {
        'hass.0.entities.dev1': obj('device', { device_id: 'dev1' }),
        'hass.0.entities.dev1.switch_plug': obj('channel', { entity_id: 'switch.plug' }),
        'hass.0.entities.dev1.switch_plug.state': obj('state', { entity_id: 'switch.plug' }),
        'hass.0.entities.zone.home': obj('channel', { entity_id: 'zone.home' }),
        'hass.0.entities.zone.home.state': obj('state', { entity_id: 'zone.home' }),
    };

    it('finds nothing if the structure did not change', () => {
        expect(getMisplacedEntityObjectIds('hass.0', flatObjects, flat, new Set(), hasCustom).ids).to.deep.equal([]);
        expect(
            getMisplacedEntityObjectIds('hass.0', groupedObjects, grouped, new Set(['dev1']), hasCustom).ids,
        ).to.deep.equal([]);
    });

    it('finds the flat objects of entities with a device when the option is switched on', () => {
        expect(
            getMisplacedEntityObjectIds('hass.0', flatObjects, grouped, new Set(['dev1']), hasCustom).ids,
        ).to.deep.equal(['hass.0.entities.switch.plug.state', 'hass.0.entities.switch.plug']);
    });

    it('finds the grouped objects and the devices when the option is switched off', () => {
        expect(getMisplacedEntityObjectIds('hass.0', groupedObjects, flat, new Set(), hasCustom).ids).to.deep.equal([
            'hass.0.entities.dev1.switch_plug.state',
            'hass.0.entities.dev1.switch_plug',
            'hass.0.entities.dev1',
        ]);
    });

    it('keeps the objects of an entity with custom settings and their device', () => {
        const objects = {
            ...groupedObjects,
            'hass.0.entities.dev1.switch_plug.state': obj(
                'state',
                { entity_id: 'switch.plug' },
                { custom: { 'history.0': { enabled: true } } },
            ),
        };
        expect(getMisplacedEntityObjectIds('hass.0', objects, flat, new Set(), hasCustom)).to.deep.equal({
            ids: [],
            keptEntityIds: ['switch.plug'],
        });
    });
});

describe('objectSync with device objects', () => {
    it('renames a device that was renamed in Home Assistant, but keeps a name given in ioBroker', () => {
        const newObj = {
            _id: 'hass.0.entities.dev1',
            type: 'device',
            common: { name: 'Coffee machine' },
            native: { device_id: 'dev1', hassName: 'Coffee machine' },
        };
        expect(getNameSuffix(newObj)).to.equal('');

        const oldObj = { type: 'device', common: { name: 'Plug' }, native: { device_id: 'dev1', hassName: 'Plug' } };
        expect(applyHassObject(newObj, oldObj)).to.equal(true);
        expect(oldObj.common.name).to.equal('Coffee machine');

        const renamed = { type: 'device', common: { name: 'Kitchen' }, native: { device_id: 'dev1', hassName: 'Plug' } };
        expect(applyHassObject(newObj, renamed)).to.equal(true);
        expect(renamed.common.name).to.equal('Kitchen');
        expect(renamed.native.hassName).to.equal('Coffee machine');
    });
});

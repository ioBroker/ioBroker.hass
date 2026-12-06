const { expect } = require('chai');
const {
    applyHassObject,
    getBinarySensorRole,
    getBooleanStateKind,
    getHassName,
    getLegacyHassName,
    getUpdatedName,
    toBooleanState,
} = require('../build/lib/objectSync');

function channel(name, hassName) {
    const native = { entity_id: 'light.kitchen' };
    if (hassName !== undefined) {
        native.hassName = hassName;
    }
    return { _id: 'hass.0.entities.light.kitchen', type: 'channel', common: { name }, native };
}

function state(suffix, name, hassName, extra = {}) {
    const native = { entity_id: 'light.kitchen', ...extra.native };
    if (hassName !== undefined) {
        native.hassName = hassName;
    }
    return {
        _id: `hass.0.entities.light.kitchen.${suffix}`,
        type: 'state',
        common: { name, type: 'string', role: 'state', read: true, write: false, ...extra.common },
        native,
    };
}

describe('objectSync.getHassName', () => {
    it('uses the friendly_name', () => {
        expect(getHassName({ entity_id: 'light.kitchen', attributes: { friendly_name: 'Kitchen' } })).to.equal(
            'Kitchen',
        );
    });

    it('falls back to the entity_id', () => {
        expect(getHassName({ entity_id: 'light.kitchen', attributes: {} })).to.equal('light.kitchen');
        expect(getHassName({ entity_id: 'light.kitchen' })).to.equal('light.kitchen');
    });
});

describe('objectSync.toBooleanState', () => {
    it('maps on and off', () => {
        expect(toBooleanState('on')).to.equal(true);
        expect(toBooleanState('off')).to.equal(false);
    });

    it('returns null if Home Assistant does not know the state', () => {
        expect(toBooleanState('unavailable')).to.equal(null);
        expect(toBooleanState('unknown')).to.equal(null);
        expect(toBooleanState(null)).to.equal(null);
        expect(toBooleanState(undefined)).to.equal(null);
    });

    it('returns false for other states', () => {
        expect(toBooleanState('heat')).to.equal(false);
    });
});

describe('objectSync.getBooleanStateKind', () => {
    const services = {
        light: { turn_on: {}, turn_off: {}, toggle: {} },
        cover: { open_cover: {}, close_cover: {} },
        sensor: {},
        input_boolean: { turn_on: {} },
    };

    it('is switchable for domains with turn_on and turn_off', () => {
        expect(getBooleanStateKind('light', services)).to.equal('switch');
    });

    it('is a read-only sensor for binary_sensor', () => {
        expect(getBooleanStateKind('binary_sensor', services)).to.equal('sensor');
    });

    it('is not created for other domains', () => {
        expect(getBooleanStateKind('sensor', services)).to.equal(null);
        expect(getBooleanStateKind('cover', services)).to.equal(null);
        expect(getBooleanStateKind('weather', services)).to.equal(null);
        // turn_off is missing
        expect(getBooleanStateKind('input_boolean', services)).to.equal(null);
    });
});

describe('objectSync.getBinarySensorRole', () => {
    it('maps the device class', () => {
        expect(getBinarySensorRole('door')).to.equal('sensor.door');
        expect(getBinarySensorRole('window')).to.equal('sensor.window');
        expect(getBinarySensorRole('motion')).to.equal('sensor.motion');
    });

    it('uses indicator for unknown or missing device classes', () => {
        expect(getBinarySensorRole('connectivity')).to.equal('indicator');
        expect(getBinarySensorRole(undefined)).to.equal('indicator');
    });
});

describe('objectSync.getLegacyHassName', () => {
    it('derives the name of the entity from the name of the state object', () => {
        expect(getLegacyHassName(state('state', 'Kitchen STATE'))).to.equal('Kitchen');
    });

    it('returns undefined if the name of the state object was changed', () => {
        expect(getLegacyHassName(state('state', 'My lamp'))).to.equal(undefined);
        expect(getLegacyHassName(state('state', ' STATE'))).to.equal(undefined);
        expect(getLegacyHassName(state('state', { en: 'Kitchen STATE' }))).to.equal(undefined);
        expect(getLegacyHassName(null)).to.equal(undefined);
    });
});

describe('objectSync.getUpdatedName', () => {
    it('renames objects that still have the name given by the adapter', () => {
        expect(getUpdatedName(channel('Cooking', 'Cooking'), channel('Kitchen', 'Kitchen'))).to.equal('Cooking');
        expect(
            getUpdatedName(state('state', 'Cooking STATE', 'Cooking'), state('state', 'Kitchen STATE', 'Kitchen')),
        ).to.equal('Cooking STATE');
        expect(
            getUpdatedName(
                state('brightness', 'Cooking brightness', 'Cooking'),
                state('brightness', 'Kitchen brightness', 'Kitchen'),
            ),
        ).to.equal('Cooking brightness');
    });

    it('keeps names changed in ioBroker', () => {
        expect(getUpdatedName(channel('Cooking', 'Cooking'), channel('My lamp', 'Kitchen'))).to.equal(undefined);
        expect(
            getUpdatedName(state('state', 'Cooking STATE', 'Cooking'), state('state', 'Lamp state', 'Kitchen')),
        ).to.equal(undefined);
        expect(
            getUpdatedName(state('state', 'Cooking STATE', 'Cooking'), state('state', { en: 'Kitchen STATE' })),
        ).to.equal(undefined);
    });

    it('does nothing if the name did not change', () => {
        expect(getUpdatedName(channel('Kitchen', 'Kitchen'), channel('Kitchen', 'Kitchen'))).to.equal(undefined);
    });

    it('does not rename objects without the name of the entity (services)', () => {
        const service = state('turn_on', 'light.kitchen', undefined, { native: { attr: 'turn_on' } });
        expect(getUpdatedName(service, state('turn_on', 'something else'))).to.equal(undefined);
    });

    describe('objects of older versions (without native.hassName)', () => {
        it('renames objects with exactly the name the older version gave them', () => {
            expect(getUpdatedName(channel('Cooking', 'Cooking'), channel('Kitchen'), 'Kitchen')).to.equal('Cooking');
            expect(
                getUpdatedName(state('state', 'Cooking STATE', 'Cooking'), state('state', 'Kitchen STATE'), 'Kitchen'),
            ).to.equal('Cooking STATE');
            expect(
                getUpdatedName(
                    state('brightness', 'Cooking brightness', 'Cooking'),
                    state('brightness', 'Kitchen brightness'),
                    'Kitchen',
                ),
            ).to.equal('Cooking brightness');
        });

        it('renames attributes created after the synchronization without the name of the entity', () => {
            expect(
                getUpdatedName(state('color_mode', 'Cooking color mode', 'Cooking'), state('color_mode', 'color mode')),
            ).to.equal('Cooking color mode');
        });

        it('keeps names changed in ioBroker, even if they end like the name given by the adapter', () => {
            expect(getUpdatedName(channel('Cooking', 'Cooking'), channel('My lamp'), 'Kitchen')).to.equal(undefined);
            expect(
                getUpdatedName(state('state', 'Cooking STATE', 'Cooking'), state('state', 'My lamp'), 'Kitchen'),
            ).to.equal(undefined);
            expect(
                getUpdatedName(
                    state('brightness', 'Cooking brightness', 'Cooking'),
                    state('brightness', 'My brightness'),
                    'Kitchen',
                ),
            ).to.equal(undefined);
        });

        it('keeps all names if the name of the state object was changed (old name unknown)', () => {
            expect(getUpdatedName(channel('Cooking', 'Cooking'), channel('Kitchen'), undefined)).to.equal(undefined);
            expect(
                getUpdatedName(
                    state('brightness', 'Cooking brightness', 'Cooking'),
                    state('brightness', 'Kitchen brightness'),
                ),
            ).to.equal(undefined);
        });
    });
});

describe('objectSync.applyHassObject', () => {
    it('renames and stores the name of the entity', () => {
        const oldObj = state('state', 'Kitchen STATE', 'Kitchen');
        oldObj.common.custom = { 'history.0': { enabled: true } };
        expect(applyHassObject(state('state', 'Cooking STATE', 'Cooking'), oldObj)).to.equal(true);
        expect(oldObj.common.name).to.equal('Cooking STATE');
        expect(oldObj.native.hassName).to.equal('Cooking');
        expect(oldObj.common.custom).to.deep.equal({ 'history.0': { enabled: true } });
    });

    it('adds native.hassName to objects of older versions without changing names', () => {
        const oldObj = state('state', 'My lamp');
        expect(applyHassObject(state('state', 'Kitchen STATE', 'Kitchen'), oldObj)).to.equal(true);
        expect(oldObj.common.name).to.equal('My lamp');
        expect(oldObj.native.hassName).to.equal('Kitchen');
    });

    it('makes state_boolean of a binary_sensor read-only and changes its role', () => {
        const oldObj = state('state_boolean', 'Door STATE_BOOLEAN', 'Door', {
            common: { type: 'boolean', role: 'switch', write: true },
        });
        const newObj = state('state_boolean', 'Door STATE_BOOLEAN', 'Door', {
            common: { type: 'boolean', role: 'sensor.door', write: false },
        });
        expect(applyHassObject(newObj, oldObj)).to.equal(true);
        expect(oldObj.common.write).to.equal(false);
        expect(oldObj.common.role).to.equal('sensor.door');
    });

    it('keeps a role changed in ioBroker if the object stays writable', () => {
        const oldObj = state('state_boolean', 'Kitchen STATE_BOOLEAN', 'Kitchen', {
            common: { type: 'boolean', role: 'switch.light', write: true },
        });
        const newObj = state('state_boolean', 'Kitchen STATE_BOOLEAN', 'Kitchen', {
            common: { type: 'boolean', role: 'switch', write: true },
        });
        expect(applyHassObject(newObj, oldObj)).to.equal(false);
        expect(oldObj.common.role).to.equal('switch.light');
    });

    it('reports no change for an unchanged object', () => {
        expect(applyHassObject(channel('Kitchen', 'Kitchen'), channel('Kitchen', 'Kitchen'))).to.equal(false);
    });
});

import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

interface HassOptions {
    host: string;
    port: number;
    password?: string;
    secure?: boolean;
    /** Accept self-signed or otherwise untrusted TLS certificates (only relevant with secure) */
    ignoreCertificateErrors?: boolean;
}

interface HassRequest {
    type: string;
    ts: number;
    cb?: (err: boolean | string | null, result?: any) => void;
}

/*
const ERRORS: Record<number, string> = {
    1: 'ERR_CANNOT_CONNECT',
    2: 'ERR_INVALID_AUTH',
    3: 'ERR_CONNECTION_LOST',
};
*/
export default class HASS extends EventEmitter {
    private socket: WebSocket | null = null;
    private readonly options: HassOptions;
    private readonly log: ioBroker.Logger;
    private currentId: number = 1;
    private readonly requests: Record<number, HassRequest> = {};
    private _connected: boolean = false;
    private connectTimeout: ReturnType<typeof setTimeout> | null = null;
    private closed: boolean = false;

    constructor(options: HassOptions, log: ioBroker.Logger) {
        super();
        this.options = {
            host: options.host || '127.0.0.1',
            port: parseInt(String(options.port), 10) || 8123,
            password: options.password,
            secure: options.secure,
            ignoreCertificateErrors: options.ignoreCertificateErrors,
        };
        this.log = log;
    }

    private subscribeEvents(socket: WebSocket, callback?: (err: boolean | string | null) => void): void {
        if (socket && typeof socket.send === 'function') {
            const id = this.currentId++;
            this.requests[id] = { type: 'subscribe_events', ts: Date.now(), cb: callback };
            socket.send(
                JSON.stringify({
                    id,
                    type: 'subscribe_events',
                }),
            );
        } else {
            callback?.('not connected');
        }
    }

    private sendCommand(
        socket: WebSocket | null,
        type: string,
        callback?: (err: boolean | string | null, result?: any) => void,
        extra?: Record<string, any>,
    ): void {
        if (socket && typeof socket.send === 'function') {
            const id = this.currentId++;
            this.requests[id] = { type, cb: callback, ts: Date.now() };
            socket.send(
                JSON.stringify({
                    id,
                    type,
                    ...extra,
                }),
            );
        } else {
            callback?.('not connected');
        }
    }

    private sendAuth(socket: WebSocket, pass: string): void {
        if (socket && typeof socket.send === 'function') {
            socket.send(
                JSON.stringify({
                    type: 'auth',
                    access_token: pass,
                }),
            );
        }
    }

    private initSocket(socket: WebSocket): void {
        socket.on('message', (msg: WebSocket.Data): void => {
            const msgStr = (msg as Buffer).toString();
            this.log.silly(msgStr);

            const response = JSON.parse(msgStr);
            if (response.type === 'event') {
                if (response.event?.data && response.event.event_type === 'system_log_event') {
                    if (response.event.data.level === 'WARNING') {
                        this.log.warn(`EVENT: ${response.event.data.message}`);
                    } else if (response.event.data.level === 'ERROR') {
                        this.log.error(`EVENT: ${response.event.data.message}`);
                    } else {
                        this.log.debug(`EVENT: ${response.event.data.message}`);
                    }
                } else if (response.event?.event_type === 'state_changed') {
                    this.emit('state_changed', response.event.data.new_state);
                } else if (
                    response.event?.event_type === 'device_registry_updated' ||
                    response.event?.event_type === 'entity_registry_updated'
                ) {
                    this.emit('registry_updated', response.event.event_type);
                }
            } else if (response.type === 'auth_required') {
                const password = this.options.password || process.env.SUPERVISOR_TOKEN;
                if (!password) {
                    this.emit('error', 'Password required. Connection closed');
                    // Without a token every reconnect would fail the same way
                    this.closed = true;
                    socket.terminate();
                } else {
                    setTimeout(() => this.sendAuth(socket, password), 50);
                }
            } else if (response.type === 'auth_invalid') {
                // Home Assistant closes the socket after this. Do not reconnect: every attempt
                // counts as a failed login there and, with ip_ban_enabled, can ban this host.
                this.emit(
                    'error',
                    `Authentication failed: ${response.message || 'invalid access token'}. Check the long-lived access token in the instance settings. No further connection attempts until the instance is restarted.`,
                );
                this.closed = true;
                socket.close();
            } else if (response.type === 'auth_ok') {
                setImmediate(() =>
                    this.subscribeEvents(socket, err => {
                        if (!err) {
                            this._connected = true;
                            this.emit('connected');
                        }
                    }),
                );
            } else if (response.id === undefined) {
                this.log.error(`Invalid answer: ${msgStr}`);
            } else {
                const request = this.requests[response.id];
                if (response.type === 'result' && request) {
                    this.log.debug(
                        `got answer for ${request.type} success = ${response.success}, result = ${JSON.stringify(response.result)}`,
                    );
                    delete this.requests[response.id];
                    // On failure pass the message of Home Assistant, e.g. "required key not provided"
                    request.cb?.(
                        response.success ? null : response.error?.message || response.error?.code || true,
                        response.result,
                    );
                }
            }
        });

        socket.on('error', (err: Error) => {
            this.socket = null;
            if (err?.message?.indexOf('RSV2 and RSV3 must be clear') !== -1) {
                // ignore deflate error
            } else {
                this.log.error(err.toString());
            }
        });

        socket.on('open', () => {
            // connection opened
        });

        socket.on('close', () => {
            this.socket = null;
            if (this._connected) {
                this._connected = false;
                this.emit('disconnected');
            }
            // A new socket can never answer these, so fail them instead of leaving them pending
            this.rejectPendingRequests('connection lost');
            if (!this.connectTimeout && !this.closed) {
                this.connectTimeout = setTimeout(() => {
                    this.connectTimeout = null;
                    this.connect();
                }, 3000);
            }
        });
    }

    private rejectPendingRequests(reason: string): void {
        for (const id of Object.keys(this.requests)) {
            const request = this.requests[Number(id)];
            delete this.requests[Number(id)];
            if (request.cb) {
                this.log.debug(`Request ${request.type} not answered: ${reason}`);
                request.cb(reason);
            }
        }
    }

    isConnected(): boolean {
        return this._connected;
    }

    getConfig(callback: (err: boolean | string | null, result?: any) => void): void {
        if (!this._connected) {
            callback('not connected');
        } else {
            this.sendCommand(this.socket, 'get_config', callback);
        }
    }

    getStates(callback: (err: boolean | string | null, result?: any) => void): void {
        if (!this._connected) {
            callback('not connected');
        } else {
            this.sendCommand(this.socket, 'get_states', callback);
        }
    }

    getServices(callback: (err: boolean | string | null, result?: any) => void): void {
        if (!this._connected) {
            callback('not connected');
        } else {
            this.sendCommand(this.socket, 'get_services', callback);
        }
    }

    /** Reads the entity registry (entity_id, device_id, ... of every registered entity) */
    getEntityRegistry(callback: (err: boolean | string | null, result?: any) => void): void {
        if (!this._connected) {
            callback('not connected');
        } else {
            this.sendCommand(this.socket, 'config/entity_registry/list', callback);
        }
    }

    /** Reads the device registry (id, name, name_by_user, manufacturer, model, ... of every device) */
    getDeviceRegistry(callback: (err: boolean | string | null, result?: any) => void): void {
        if (!this._connected) {
            callback('not connected');
        } else {
            this.sendCommand(this.socket, 'config/device_registry/list', callback);
        }
    }

    getPanels(callback: (err: boolean | string | null, result?: any) => void): void {
        if (!this._connected) {
            callback('not connected');
        } else {
            this.sendCommand(this.socket, 'get_panels', callback);
        }
    }

    /**
     * Calls a service. With returnResponse, the result contains the data that the service returns
     * (`response`); only for services that return data (`response` in their description).
     */
    callService(
        service: string,
        domain: string,
        serviceData: Record<string, any>,
        target: Record<string, any>,
        callback: (err: boolean | string | null, result?: any) => void,
        returnResponse?: boolean,
    ): void {
        if (!this._connected) {
            callback('not connected');
        } else {
            this.sendCommand(this.socket, 'call_service', callback, {
                domain: domain || '',
                service,
                service_data: serviceData,
                target,
                // Older versions of Home Assistant do not know this key
                ...(returnResponse ? { return_response: true } : {}),
            });
        }
    }

    connect(): void {
        if (this.connectTimeout) {
            clearTimeout(this.connectTimeout);
            this.connectTimeout = null;
        }

        this.socket = new WebSocket(
            `ws${this.options.secure ? 's' : ''}://${this.options.host}:${this.options.port}/${this.options.host === 'supervisor' ? 'core' : 'api'}/websocket`,
            {
                perMessageDeflate: false,
                rejectUnauthorized: !(this.options.secure && this.options.ignoreCertificateErrors),
            },
        );

        this.initSocket(this.socket);
    }

    close(): void {
        if (this.connectTimeout) {
            clearTimeout(this.connectTimeout);
            this.connectTimeout = null;
        }
        this.closed = true;
        this.removeAllListeners('state_changed');
        this.removeAllListeners('registry_updated');
        if (this.socket) {
            this.socket.close();
        }
    }
}

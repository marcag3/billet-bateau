type Request = {
    name: string;
    clientId: string;
    mode: 'shared' | 'exclusive';
    work: () => unknown;
    settle: { resolve: (value: unknown) => void; reject: (error: unknown) => void };
};

/** The locks of the browser, which its tabs share: `tab(id)` gives the `navigator.locks` of one of them. */
export function createLockManager() {
    let held: Request[] = [];
    let pending: Request[] = [];

    const isFree = ({ name, mode }: Request) =>
        held.every((other) => other.name !== name || (mode === 'shared' && other.mode === 'shared'));

    function grantNext(): void {
        const next = pending.find(
            (request) => isFree(request) && !pending.slice(0, pending.indexOf(request)).some(({ name }) => name === request.name),
        );
        if (next !== undefined) {
            pending = pending.filter((request) => request !== next);
            grant(next);
            grantNext();
        }
    }

    function grant(request: Request): void {
        held.push(request);
        const release = (settle: () => void) => {
            settle();
            if (held.includes(request)) {
                held = held.filter((other) => other !== request);
                grantNext();
            }
        };
        void Promise.resolve()
            .then(request.work)
            .then(
                (value) => release(() => request.settle.resolve(value)),
                (error: unknown) => release(() => request.settle.reject(error)),
            );
    }

    return {
        tab: (clientId: string): LockManager => {
            const describe = ({ name, mode, clientId: of }: Request) => ({ name, mode, clientId: of });

            return {
                query: async () => ({ held: held.map(describe), pending: pending.map(describe) }),
                request: (name: string, options: LockOptions, work: LockGrantedCallback<unknown>) =>
                    new Promise((resolve, reject) => {
                        const { mode = 'exclusive', steal, signal } = options;
                        const request: Request = {
                            name,
                            clientId,
                            mode,
                            work: () => work({ name, mode }),
                            settle: { resolve, reject },
                        };
                        signal?.addEventListener('abort', () => {
                            if (pending.includes(request)) {
                                pending = pending.filter((other) => other !== request);
                                reject(signal.reason);
                            }
                        });
                        if (steal) {
                            held.filter((other) => other.name === name).forEach((other) => {
                                other.settle.reject(new DOMException('Lock broken', 'AbortError'));
                            });
                            held = held.filter((other) => other.name !== name);
                            grant(request);
                        } else {
                            pending.push(request);
                            grantNext();
                        }
                    }),
            } as unknown as LockManager;
        },
    };
}

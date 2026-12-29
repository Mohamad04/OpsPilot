import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export function exclusiveLock(path) {
    mkdirSync(dirname(path), { recursive: true });
    let fd;
    try { fd = openSync(path, 'wx', 0o600); } catch { throw Error('Provisioning lock exists; inspect the owning process before recovery'); }
    writeFileSync(fd, JSON.stringify({ pid: process.pid })); fsyncSync(fd);
    return () => { closeSync(fd); unlinkSync(path); };
}

export class Manifest {
    constructor(path, target) {
        this.path = path;
        this.data = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8'))
            : { version: 1, target, steps: {}, pending: null, complete: false };
        if (this.data.version !== 1 || !isDeepStrictEqual(this.data.target, target)
            || typeof this.data.steps !== 'object' || !this.data.steps || Array.isArray(this.data.steps)) throw Error('Manifest target or format mismatch');
    }
    save() {
        mkdirSync(dirname(this.path), { recursive: true });
        const temporary = `${this.path}.new`;
        // A leftover .new is evidence of an interrupted durable write; never overwrite it silently.
        const fd = openSync(temporary, 'wx', 0o600);
        try { writeFileSync(fd, JSON.stringify(this.data, null, 2) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
        renameSync(temporary, this.path);
    }
    async step(key, input, action) {
        const existing = this.data.steps[key];
        if (existing) {
            if (!isDeepStrictEqual(existing.input, input)) throw Error('Completed step differs from the current plan');
            return existing.receipt;
        }
        if (this.data.pending) throw Error('Pending operation must be reconciled before another write');
        this.data.pending = { key, input };
        this.save();
        const receipt = await action();
        this.finish(receipt);
        return receipt;
    }
    finish(receipt) {
        const pending = this.data.pending;
        if (!pending || receipt === undefined) throw Error('No durable operation to finish');
        this.data.steps[pending.key] = { input: pending.input, receipt };
        this.data.pending = null;
        this.save();
    }
}

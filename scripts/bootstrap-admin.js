// Local operator command only. Credentials are never accepted as command-line arguments.
const readline = require('node:readline/promises');
const { Writable } = require('node:stream');
const db = require('../src/config/database');
const { credentials } = require('../src/modules/admin/admin.validation');
const { bootstrap } = require('../src/modules/admin/admin-auth.service');

async function run() {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Interactive terminal required');
    let hidden = false;
    const output = new Writable({
        write(chunk, encoding, done) {
            if (!hidden) process.stdout.write(chunk);
            done();
        }
    });
    const rl = readline.createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
    try {
        const email = await rl.question('Administrator email: ');
        hidden = true;
        process.stdout.write('Password (16+ characters, hidden): ');
        const password = await rl.question('');
        process.stdout.write('\nRepeat password: ');
        const confirm = await rl.question('');
        process.stdout.write('\n');
        if (password !== confirm) throw Error('Mismatch');
        await bootstrap(credentials({ email, password }));
        console.log('First Super Admin created.');
    } finally {
        rl.close();
    }
}

run().catch(error => {
    console.error(error.code === 'ADMIN_CONFLICT' ? 'An administrator already exists.'
        : 'Setup failed. Check the interactive terminal, credentials and database setup.');
    process.exitCode = 1;
}).finally(() => db.destroy());

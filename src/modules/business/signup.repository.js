const db = require('../../config/database');
const AppError = require('../../shared/errors/app.error');
const roleRepository = require('../roles/role.repository');
const productRepository = require('../products/product.repository');

exports.issue = (email, emailKey, nonce, mac) => db.transaction(async trx => {
    if (await trx('users').where({ email }).first('id')) return false;
    const key = { email_key: emailKey };
    const fields = { nonce, code_mac: mac, token_hash: null, failures: 0, issued_at: trx.fn.now(3),
        expires_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 5 MINUTE') };
    // Upsert the initial row before locking so simultaneous first requests serialize.
    await trx('signup_challenges').insert({ ...key, ...fields, window_start: trx.fn.now(3), sends: 0 })
        .onConflict('email_key').merge(['email_key']);
    const query = () => trx('signup_challenges').where(key);
    const row = await query().forUpdate().first('sends', 'window_start',
        trx.raw('issued_at > UTC_TIMESTAMP(3) - INTERVAL 60 SECOND AS cooling'),
        trx.raw('window_start > UTC_TIMESTAMP(3) - INTERVAL 1 HOUR AS recent'),
        trx.raw('token_hash IS NOT NULL AND expires_at > UTC_TIMESTAMP(3) AS verified'));
    if (row.verified || (row.sends && row.cooling) || (row.recent && row.sends >= 5)) return false;
    await query().update({ ...fields, sends: row.recent ? row.sends + 1 : 1,
        window_start: row.recent ? row.window_start : trx.fn.now(3) });
    return true;
});

exports.invalidate = (emailKey, nonce) => db('signup_challenges')
    .where({ email_key: emailKey, nonce }).update({ code_mac: null, token_hash: null });

exports.verify = (emailKey, matches, tokenHash) => db.transaction(async trx => {
    const query = () => trx('signup_challenges').where({ email_key: emailKey });
    const row = await query().whereNotNull('code_mac').where('failures', '<', 5)
        .where('expires_at', '>', trx.fn.now(3)).forUpdate().first('nonce', 'code_mac');
    if (!row) return false;
    if (!matches(row)) {
        await query().increment('failures');
        return false;
    }
    await query().update({ code_mac: null, token_hash: tokenHash,
        expires_at: trx.raw('UTC_TIMESTAMP(3) + INTERVAL 15 MINUTE') });
    return true;
});

exports.register = (owner, emailKey, tokenHash, businessCode, passwordHash, policy) =>
    db.transaction(async trx => {
        const key = { email_key: emailKey, token_hash: tokenHash };
        const consumed = await trx('signup_challenges').where(key)
            .where('expires_at', '>', trx.fn.now(3)).update({ token_hash: null });
        if (!consumed) throw new AppError('INVALID_SIGNUP_TOKEN');

        const type = await trx('business_types').where({ code: owner.businessTypeCode, is_active: 1 })
            .forShare().first('id');
        if (!type) throw new AppError('BUSINESS_TYPE_UNAVAILABLE');
        const active = (table, codes) => trx(table).whereIn('code', codes)
            .where({ is_active: 1 }).forShare().select('id', 'code');
        const permissions = await active('permissions', policy.ownerPermissions);
        const features = await active('features', policy.glassTrialFeatures);
        if (!permissions.some(p => p.code === 'business.view') || !features.length) {
            throw new AppError('SIGNUP_UNAVAILABLE');
        }

        const contact = { email: owner.email, mobile: owner.mobile };
        const [business_id] = await trx('businesses').insert({
            ...contact, business_type_id: type.id, business_code: businessCode,
            business_name: owner.businessName, gst_enabled: owner.gstEnabled, gstin: owner.gstin
        });
        const [branch_id] = await trx('branches').insert({
            business_id, branch_code: 'MAIN', branch_name: owner.branchName,
            is_main_branch: true, mobile: owner.mobile, gstin: owner.gstin
        });
        let user_id;
        try {
            [user_id] = await trx('users').insert({
                ...contact, business_id, branch_id, full_name: owner.fullName, is_owner: true,
                password_hash: await passwordHash(), email_verified_at: trx.fn.now(3)
            });
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') throw new AppError('SIGNUP_CONFLICT');
            throw error;
        }
        const [role_id] = await trx('roles').insert({
            business_id, code: 'OWNER', name: 'Owner', is_system: true
        });
        await trx('user_roles').insert({ business_id, user_id, role_id });
        await trx('role_permissions').insert(permissions.map(p => ({
            business_id, role_id, permission_id: p.id
        })));
        await roleRepository.createDefaults(trx, business_id, permissions);
        if (owner.businessTypeCode === 'GLASS_HARDWARE') {
            await productRepository.createDefaults(trx, business_id);
        }
        await trx('business_features').insert(features.map(f => ({
            business_id, feature_id: f.id, is_enabled: true
        })));
        const end = trx.raw('UTC_TIMESTAMP(3) + INTERVAL 7 DAY');
        await trx('subscriptions').insert({
            business_id, status: 'TRIAL', amount: 0, starts_at: trx.fn.now(3), ends_at: end, trial_ends_at: end
        });
        const trial = await trx('subscriptions').where({ business_id, status: 'TRIAL' })
            .first('starts_at as startsAt', 'trial_ends_at as endsAt');
        return { businessCode, trial };
    });

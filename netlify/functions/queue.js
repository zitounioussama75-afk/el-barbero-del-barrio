const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, x-admin-pin',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};

const json = (statusCode, body) => ({
  statusCode,
  headers,
  body: JSON.stringify(body)
});

const env = () => ({
  url: (process.env.SUPABASE_URL || '').replace(/\/$/, ''),
  key: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  pin: process.env.ADMIN_PIN || ''
});

async function db(path, options = {}) {
  const { url, key } = env();

  if (!url || !key) {
    throw new Error('Configuration Supabase manquante dans Netlify.');
  }

  const r = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(options.headers || {})
    }
  });

  const t = await r.text();
  if (!r.ok) throw new Error(t || 'Erreur base de données');
  return t ? JSON.parse(t) : [];
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  try {
    if (event.httpMethod === 'GET') {
      const token = event.queryStringParameters?.token;

      if (token) {
        const rows = await db(
          `barbero_queue?token=eq.${encodeURIComponent(token)}&status=eq.waiting&select=id,name,created_at`
        );

        if (!rows.length) {
          return json(404, { error: 'Ticket terminé ou introuvable.' });
        }

        const all = await db(
          `barbero_queue?status=eq.waiting&created_at=lt.${encodeURIComponent(rows[0].created_at)}&select=id`
        );

        return json(200, {
          name: rows[0].name,
          position: all.length + 1,
          ahead: all.length,
          status: 'waiting'
        });
      }

      if (!env().pin || event.headers['x-admin-pin'] !== env().pin) {
        return json(401, { error: 'Code barbier incorrect.' });
      }

      const rows = await db(
        'barbero_queue?status=eq.waiting&select=id,name,phone,token,created_at&order=created_at.asc'
      );

      return json(200, { clients: rows });
    }

    if (event.httpMethod === 'POST') {
      const body = JSON.parse(event.body || '{}');

      if (body.action === 'join') {
        const name = String(body.name || '').trim();
        const phone = String(body.phone || '').trim();

        if (name.length < 2 || name.length > 80 ||
            phone.replace(/[^0-9]/g, '').length < 8) {
          return json(400, { error: 'Prénom ou téléphone invalide.' });
        }

        const token = crypto.randomUUID();
        const rows = await db('barbero_queue', {
          method: 'POST',
          body: JSON.stringify({ name, phone, token, status: 'waiting' })
        });

        return json(201, { client: { token: rows[0].token } });
      }

      if (!env().pin || event.headers['x-admin-pin'] !== env().pin) {
        return json(401, { error: 'Code barbier incorrect.' });
      }

      if (body.action === 'add') {
        if (!body.name || !body.phone) {
          return json(400, { error: 'Nom et téléphone obligatoires.' });
        }

        const token = crypto.randomUUID();
        const rows = await db('barbero_queue', {
          method: 'POST',
          body: JSON.stringify({
            name: String(body.name).slice(0, 80),
            phone: String(body.phone).slice(0, 30),
            token,
            status: 'waiting'
          })
        });

        return json(200, { client: rows[0] });
      }

      if (body.action === 'next') {
        const rows = await db(
          'barbero_queue?status=eq.waiting&select=id&order=created_at.asc&limit=1'
        );

        if (rows.length) {
          await db(`barbero_queue?id=eq.${rows[0].id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'done' })
          });
        }

        return json(200, { ok: true });
      }

      if (body.action === 'remove' && body.id) {
        await db(`barbero_queue?id=eq.${encodeURIComponent(body.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'removed' })
        });

        return json(200, { ok: true });
      }

      return json(400, { error: 'Action inconnue.' });
    }

    return json(405, { error: 'Méthode non autorisée.' });

  } catch (e) {
    return json(500, { error: e.message || 'Erreur serveur.' });
  }
};
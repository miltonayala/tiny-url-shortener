import React, { useState, useEffect } from 'react';

declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;

const COPY = {
  en: {
    title: 'TinyLink',
    subtitle: 'Fast, secure, minimal URL shortener.',
    placeholder: 'Paste your long URL here (https://...)',
    customPlaceholder: 'Custom word (optional)',
    shortenBtn: 'Shorten',
    copyBtn: 'Copy',
    copied: 'Copied!',
    loginToggle: 'Account',
    logout: 'Logout',
    usernameOrEmail: 'Username or email',
    username: 'Username',
    password: 'Password',
    email: 'Email',
    code: '6-digit code',
    signIn: 'Sign in',
    signUp: 'Create account',
    sendCode: 'Send verification code',
    verifyCreate: 'Verify & create account',
    codeSentInfo: "We sent a code to your email. Didn't get it? Check your spam folder.",
    resend: 'Resend code',
    yourLinks: 'Your links',
    adminLinks: 'All links (admin)',
    edit: 'Edit',
    save: 'Save',
    delete: 'Delete',
    expires: 'Expires',
    never: 'Never',
    handlePlaceholder: 'Custom handle',
  },
  es: {
    title: 'TinyLink',
    subtitle: 'Acortador de enlaces rápido, seguro y minimalista.',
    placeholder: 'Pega tu enlace largo aquí (https://...)',
    customPlaceholder: 'Palabra personalizada (opcional)',
    shortenBtn: 'Acortar',
    copyBtn: 'Copiar',
    copied: '¡Copiado!',
    loginToggle: 'Cuenta',
    logout: 'Cerrar sesión',
    usernameOrEmail: 'Usuario o correo',
    username: 'Usuario',
    password: 'Contraseña',
    email: 'Correo',
    code: 'Código de 6 dígitos',
    signIn: 'Entrar',
    signUp: 'Crear cuenta',
    sendCode: 'Enviar código de verificación',
    verifyCreate: 'Verificar y crear cuenta',
    codeSentInfo: 'Enviamos un código a tu correo. ¿No lo recibiste? Revisa tu carpeta de spam.',
    resend: 'Reenviar código',
    yourLinks: 'Tus enlaces',
    adminLinks: 'Todos los enlaces (admin)',
    edit: 'Editar',
    save: 'Guardar',
    delete: 'Eliminar',
    expires: 'Expira',
    never: 'Nunca',
    handlePlaceholder: 'Palabra personalizada',
  },
};

// Built from the current origin (your domain once live) plus the handle or ID,
// so the dashboard never shows a stale stored URL.
const shortUrlFor = (item: { id: string; custom_url_handle?: string | null }) =>
  `${window.location.origin}/${item.custom_url_handle || item.id}`;

const post = async (endpoint: string, body: unknown) => {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
};

export default function App() {
  const [lang, setLang] = useState<'en' | 'es'>('en');
  const t = COPY[lang];

  const [url, setUrl] = useState('');
  const [customHandle, setCustomHandle] = useState('');
  const [shortResult, setShortResult] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  // Auth & dashboard state
  const [authOpen, setAuthOpen] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [verificationToken, setVerificationToken] = useState('');
  const [cooldown, setCooldown] = useState(0); // seconds until "Resend code" is available
  const [token, setToken] = useState<string | null>(localStorage.getItem('token'));
  const [user, setUser] = useState<any>(JSON.parse(localStorage.getItem('user') || 'null'));
  const [links, setLinks] = useState<any[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editUrl, setEditUrl] = useState('');
  const [editHandle, setEditHandle] = useState('');

  const fetchLinks = async (authToken: string) => {
    const res = await fetch('/api/urls', { headers: { Authorization: `Bearer ${authToken}` } });
    if (res.ok) setLinks(await res.json());
  };

  useEffect(() => {
    if (token) fetchLinks(token);
  }, [token]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const handleShorten = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setShortResult('');
    try {
      const data = await fetch('/api/shorten', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ original_url: url, custom_url_handle: customHandle }),
      }).then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        return json;
      });
      setShortResult(data.shortened_url);
      setUrl('');
      setCustomHandle('');
      if (token) fetchLinks(token);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const resetAuthForm = () => {
    setCodeSent(false);
    setCode('');
    setVerificationToken('');
    setCooldown(0);
    setError('');
  };

  // Emails a code (first send or resend) and starts the resend cooldown.
  const requestCode = async () => {
    const sent = await post('/api/auth/send-code', { email });
    setVerificationToken(sent.verificationToken);
    setCodeSent(true);
    setCooldown(30);
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      let data;
      if (!isRegister) {
        data = await post('/api/auth/login', { identifier, password });
      } else if (!codeSent) {
        // Step 1: email a verification code
        await requestCode();
        return;
      } else {
        // Step 2: confirm the code, then create the account
        const verified = await post('/api/auth/verify-code', { email, code, verificationToken });
        data = await post('/api/auth/register', {
          username: identifier,
          email,
          password,
          emailToken: verified.emailToken,
          fingerprint: {
            language: navigator.language,
            platform: navigator.platform,
            screen: `${window.screen.width}x${window.screen.height}`,
          },
        });
      }

      localStorage.setItem('token', data.token);
      localStorage.setItem('user', JSON.stringify(data.user));
      setToken(data.token);
      setUser(data.user);
      setAuthOpen(false);
      setIdentifier('');
      setEmail('');
      setPassword('');
      resetAuthForm();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setToken(null);
    setUser(null);
    setLinks([]);
  };

  const handleDelete = async (id: string) => {
    if (!token) return;
    await fetch(`/api/urls/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    fetchLinks(token);
  };

  const handleSaveEdit = async (id: string) => {
    if (!token) return;
    const res = await fetch(`/api/urls/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ original_url: editUrl, custom_url_handle: editHandle }),
    });
    if (res.ok) {
      setEditingId(null);
      fetchLinks(token);
    }
  };

  return (
    <div className="page">
      <header className="topbar">
        <button className="ghost" onClick={() => setLang(lang === 'en' ? 'es' : 'en')}>
          {lang === 'en' ? 'Español' : 'English'}
        </button>

        {user ? (
          <div className="account">
            <span>
              <strong>{user.username}</strong> <span className="muted">({user.role})</span>
            </span>
            <button className="ghost" onClick={handleLogout}>{t.logout}</button>
          </div>
        ) : (
          <button className="ghost" onClick={() => setAuthOpen(!authOpen)}>
            {t.loginToggle} {authOpen ? '▲' : '▼'}
          </button>
        )}
      </header>

      {authOpen && !user && (
        <form className="card auth" onSubmit={handleAuth}>
          <div className="tabs">
            <button type="button" className={!isRegister ? 'tab active' : 'tab'} onClick={() => { setIsRegister(false); resetAuthForm(); }}>
              {t.signIn}
            </button>
            <button type="button" className={isRegister ? 'tab active' : 'tab'} onClick={() => { setIsRegister(true); resetAuthForm(); }}>
              {t.signUp}
            </button>
          </div>

          <input
            placeholder={isRegister ? t.username : t.usernameOrEmail}
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            required
            disabled={codeSent}
          />
          {isRegister && (
            <input type="email" placeholder={t.email} value={email} onChange={(e) => setEmail(e.target.value)} required disabled={codeSent} />
          )}
          <input type="password" placeholder={t.password} value={password} onChange={(e) => setPassword(e.target.value)} required disabled={codeSent} />

          {isRegister && codeSent && (
            <>
              <p className="muted small">{t.codeSentInfo}</p>
              <input
                inputMode="numeric"
                placeholder={t.code}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
                autoFocus
              />
              <button type="button" className="ghost" onClick={() => requestCode().catch((err) => setError((err as Error).message))} disabled={cooldown > 0}>
                {cooldown > 0 ? `${t.resend} (${cooldown}s)` : t.resend}
              </button>
            </>
          )}

          <button type="submit" className="primary">
            {!isRegister ? t.signIn : codeSent ? t.verifyCreate : t.sendCode}
          </button>
        </form>
      )}

      <section className="hero">
        <h1>{t.title}</h1>
        <p className="muted">{t.subtitle}</p>
      </section>

      <form className="card shortener" onSubmit={handleShorten}>
        <input
          className="url-input"
          type="url"
          placeholder={t.placeholder}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
        />
        <div className="row">
          <input
            type="text"
            placeholder={t.customPlaceholder}
            value={customHandle}
            onChange={(e) => setCustomHandle(e.target.value.replace(/[^a-zA-Z0-9-]/g, ''))}
            maxLength={30}
          />
          <button type="submit" className="primary">{t.shortenBtn}</button>
        </div>
      </form>

      {error && <p className="error">{error}</p>}

      {shortResult && (
        <div className="card result">
          <a href={shortResult} target="_blank" rel="noreferrer">{shortResult}</a>
          <button
            className="ghost"
            onClick={() => {
              navigator.clipboard.writeText(shortResult);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? t.copied : t.copyBtn}
          </button>
        </div>
      )}

      {user && (
        <section className="dashboard">
          <h2>{user.role === 'admin' ? t.adminLinks : t.yourLinks}</h2>
          {links.map((item) => (
            <div key={item.id} className="card link-row">
              {editingId === item.id ? (
                <div className="edit-form">
                  <input value={editUrl} onChange={(e) => setEditUrl(e.target.value)} />
                  <input value={editHandle} onChange={(e) => setEditHandle(e.target.value)} placeholder={t.handlePlaceholder} />
                  <button className="primary" onClick={() => handleSaveEdit(item.id)}>{t.save}</button>
                </div>
              ) : (
                <div className="link-info">
                  <a href={shortUrlFor(item)} target="_blank" rel="noreferrer">{shortUrlFor(item)}</a>
                  <div className="muted small truncate">{item.original_url}</div>
                  <div className="muted small">
                    {t.expires}: {item.expiration_date ? new Date(item.expiration_date).toLocaleDateString() : t.never}
                  </div>
                </div>
              )}
              <div className="actions">
                <button className="ghost" onClick={() => { setEditingId(item.id); setEditUrl(item.original_url); setEditHandle(item.custom_url_handle || ''); }}>{t.edit}</button>
                <button className="ghost danger" onClick={() => handleDelete(item.id)}>{t.delete}</button>
              </div>
            </div>
          ))}
        </section>
      )}
      <footer className="footer muted small">
        v{__APP_VERSION__} · {__APP_COMMIT__} · <a href="/api/docs/">API docs</a>
      </footer>
    </div>
  );
}

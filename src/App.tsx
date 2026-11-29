import React, { useState, useEffect } from 'react';

const PRESET_WORDS = [
  'launch', 'promo', 'quick', 'event', 'offer',
  'guide', 'share', 'turbo', 'spark', 'link'
];

const COPY = {
  en: {
    title: 'TinyLink',
    subtitle: 'Fast, secure, minimal URL shortener.',
    placeholder: 'Paste your long URL here (https://...)',
    customPlaceholder: 'Custom word (optional)',
    presets: 'Quick words:',
    shortenBtn: 'Shorten',
    copyBtn: 'Copy',
    copied: 'Copied!',
    loginToggle: 'Account / Login',
    logout: 'Logout',
    usernameOrEmail: 'Username or Email',
    password: 'Password',
    email: 'Email (for sign up)',
    username: 'Username (for sign up)',
    signIn: 'Sign In',
    signUp: 'Create Account',
    yourLinks: 'Your Links',
    adminLinks: 'All System Links (Admin)',
    edit: 'Edit',
    save: 'Save',
    delete: 'Delete',
    expires: 'Expires:',
    never: 'Never (Account)',
  },
  es: {
    title: 'TinyLink',
    subtitle: 'Acortador de enlaces rápido, seguro y minimalista.',
    placeholder: 'Pega tu enlace largo aquí (https://...)',
    customPlaceholder: 'Palabra personalizada (opcional)',
    presets: 'Palabras rápidas:',
    shortenBtn: 'Acortar',
    copyBtn: 'Copiar',
    copied: '¡Copiado!',
    loginToggle: 'Cuenta / Iniciar Sesión',
    logout: 'Cerrar Sesión',
    usernameOrEmail: 'Usuario o Correo',
    password: 'Contraseña',
    email: 'Correo (para registro)',
    username: 'Usuario (para registro)',
    signIn: 'Entrar',
    signUp: 'Crear Cuenta',
    yourLinks: 'Tus Enlaces',
    adminLinks: 'Todos los Enlaces (Admin)',
    edit: 'Editar',
    save: 'Guardar',
    delete: 'Eliminar',
    expires: 'Expira:',
    never: 'Nunca (Cuenta)',
  }
};

export default function App() {
  const [lang, setLang] = useState<'en' | 'es'>('en');
  const t = COPY[lang];

  const [url, setUrl] = useState('');
  const [customHandle, setCustomHandle] = useState('');
  const [shortResult, setShortResult] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  // Auth & Dashboard state
  const [authOpen, setAuthOpen] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState<string | null>(localStorage.getItem('token'));
  const [user, setUser] = useState<any>(JSON.parse(localStorage.getItem('user') || 'null'));
  const [links, setLinks] = useState<any[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editUrl, setEditUrl] = useState('');
  const [editHandle, setEditHandle] = useState('');

  const fetchLinks = async (authToken: string) => {
    const res = await fetch('/api/urls', {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (res.ok) setLinks(await res.json());
  };

  useEffect(() => {
    if (token) fetchLinks(token);
  }, [token]);

  const handleShorten = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setShortResult('');
    const res = await fetch('/api/shorten', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({ original_url: url, custom_url_handle: customHandle })
    });
    const data = await res.json();
    if (!res.ok) return setError(data.error);
    setShortResult(data.shortened_url);
    setUrl('');
    setCustomHandle('');
    if (token) fetchLinks(token);
  };

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const endpoint = isRegister ? '/api/auth/register' : '/api/auth/login';
    const body = isRegister
      ? {
          username: identifier,
          email,
          password,
          fingerprint: { language: navigator.language, platform: navigator.platform, screen: `${window.screen.width}x${window.screen.height}` }
        }
      : { identifier, password };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) return setError(data.error);

    localStorage.setItem('token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
    setAuthOpen(false);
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
    await fetch(`/api/urls/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` }
    });
    fetchLinks(token);
  };

  const handleSaveEdit = async (id: string) => {
    if (!token) return;
    const res = await fetch(`/api/urls/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ original_url: editUrl, custom_url_handle: editHandle })
    });
    if (res.ok) {
      setEditingId(null);
      fetchLinks(token);
    }
  };

  return (
    <div style={{ maxWidth: 760, margin: '40px auto', padding: '0 20px', fontFamily: 'system-ui, sans-serif' }}>
      {/* Top Bar: Language Toggle + Expandable Auth */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 32 }}>
        <button onClick={() => setLang(lang === 'en' ? 'es' : 'en')} style={{ padding: '6px 12px', cursor: 'pointer' }}>
          {lang === 'en' ? '🇪🇸 Español' : '🇺🇸 English'}
        </button>

        <div>
          {user ? (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <span><strong>{user.username}</strong> ({user.role})</span>
              <button onClick={handleLogout} style={{ padding: '6px 12px', cursor: 'pointer' }}>{t.logout}</button>
            </div>
          ) : (
            <button onClick={() => setAuthOpen(!authOpen)} style={{ padding: '6px 14px', cursor: 'pointer' }}>
              {t.loginToggle} {authOpen ? '▲' : '▼'}
            </button>
          )}
        </div>
      </div>

      {/* Expandable Inline Login / Register Menu */}
      {authOpen && !user && (
        <form onSubmit={handleAuth} style={{ padding: 20, border: '1px solid #ddd', borderRadius: 8, marginBottom: 24, display: 'grid', gap: 10 }}>
          <div style={{ display: 'flex', gap: 10 }}>
            <button type="button" onClick={() => setIsRegister(false)} style={{ fontWeight: !isRegister ? 'bold' : 'normal' }}>{t.signIn}</button>
            <button type="button" onClick={() => setIsRegister(true)} style={{ fontWeight: isRegister ? 'bold' : 'normal' }}>{t.signUp}</button>
          </div>
          <input
            placeholder={isRegister ? t.username : t.usernameOrEmail}
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            required
            style={{ padding: 10 }}
          />
          {isRegister && (
            <input
              type="email"
              placeholder={t.email}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              style={{ padding: 10 }}
            />
          )}
          <input
            type="password"
            placeholder={t.password}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            style={{ padding: 10 }}
          />
          <button type="submit" style={{ padding: 10, background: '#111', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer' }}>
            {isRegister ? t.signUp : t.signIn}
          </button>
        </form>
      )}

      {/* Hero Shortener Box */}
      <h1 style={{ fontSize: 36, marginBottom: 4 }}>{t.title}</h1>
      <p style={{ color: '#555', marginBottom: 24 }}>{t.subtitle}</p>

      <form onSubmit={handleShorten} style={{ display: 'grid', gap: 12 }}>
        <input
          type="url"
          placeholder={t.placeholder}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          required
          style={{ padding: 16, fontSize: 18, borderRadius: 8, border: '2px solid #222' }}
        />

        <div style={{ display: 'flex', gap: 10 }}>
          <input
            type="text"
            placeholder={t.customPlaceholder}
            value={customHandle}
            onChange={(e) => setCustomHandle(e.target.value.replace(/[^a-zA-Z0-9-]/g, ''))}
            maxLength={30}
            style={{ flex: 1, padding: 12, fontSize: 15, borderRadius: 8, border: '1px solid #ccc' }}
          />
          <button type="submit" style={{ padding: '12px 28px', fontSize: 16, background: '#0070f3', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}>
            {t.shortenBtn}
          </button>
        </div>

        {/* 10 Quick Preset Words */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 13 }}>
          <span style={{ color: '#666' }}>{t.presets}</span>
          {PRESET_WORDS.map((word) => (
            <button
              key={word}
              type="button"
              onClick={() => setCustomHandle(`${word}-${Math.floor(10 + Math.random() * 89)}`)}
              style={{ padding: '3px 8px', borderRadius: 4, border: '1px solid #ddd', background: '#f9f9f9', cursor: 'pointer' }}
            >
              {word}
            </button>
          ))}
        </div>
      </form>

      {error && <p style={{ color: 'crimson', marginTop: 12 }}>{error}</p>}

      {shortResult && (
        <div style={{ marginTop: 20, padding: 16, background: '#f0f7ff', borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <a href={shortResult} target="_blank" rel="noreferrer" style={{ fontSize: 18, fontWeight: 'bold' }}>{shortResult}</a>
          <button
            onClick={() => { navigator.clipboard.writeText(shortResult); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
            style={{ padding: '8px 16px', cursor: 'pointer' }}
          >
            {copied ? t.copied : t.copyBtn}
          </button>
        </div>
      )}

      {/* User / Admin Dashboard (Same Page) */}
      {user && (
        <div style={{ marginTop: 48 }}>
          <h2>{user.role === 'admin' ? t.adminLinks : t.yourLinks}</h2>
          {links.map((item) => (
            <div key={item.id} style={{ padding: 14, borderBottom: '1px solid #eee', display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              {editingId === item.id ? (
                <div style={{ flex: 1, display: 'grid', gap: 8 }}>
                  <input value={editUrl} onChange={(e) => setEditUrl(e.target.value)} style={{ padding: 6 }} />
                  <input value={editHandle} onChange={(e) => setEditHandle(e.target.value)} placeholder="Custom handle" style={{ padding: 6 }} />
                  <button onClick={() => handleSaveEdit(item.id)} style={{ width: 90 }}>{t.save}</button>
                </div>
              ) : (
                <div style={{ overflow: 'hidden' }}>
                  <div><a href={item.shortened_url} target="_blank" rel="noreferrer"><strong>{item.shortened_url}</strong></a></div>
                  <div style={{ fontSize: 13, color: '#555', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.original_url}</div>
                  <div style={{ fontSize: 12, color: '#888' }}>
                    {t.expires} {item.expiration_date ? new Date(item.expiration_date).toLocaleDateString() : t.never}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button onClick={() => { setEditingId(item.id); setEditUrl(item.original_url); setEditHandle(item.custom_url_handle || ''); }}>{t.edit}</button>
                <button onClick={() => handleDelete(item.id)} style={{ color: 'crimson' }}>{t.delete}</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
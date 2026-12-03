import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Wallet, keccak256, toUtf8Bytes, verifyMessage } from 'ethers';
import { groth16 } from 'snarkjs';
import { Html5Qrcode } from 'html5-qrcode';
import { encryptJson, decryptJson } from './crypto.js';
import {
  IconCheckCircle,
  IconEncrypted,
  IconFingerprint,
  IconInfo,
  IconKey,
  IconLock,
  IconLockOpen,
  IconMemory,
  IconPin,
  IconQrScanner,
  IconRefresh,
  IconScience,
  IconShieldLock,
  IconWallet,
} from '../../shared/Icons.jsx';
import './styles.css';

const API = import.meta.env.VITE_API_URL || '';
const ZK_ENABLED = String(import.meta.env.VITE_ZK_ENABLED || 'false') === 'true';
const STORE = 'aarogyan.encryptedCredential';

function canonical(s) {
  const data = {
    credentialId: String(s.credentialId),
    patientReference: String(s.patientReference || ''),
    patientName: String(s.patientName || ''),
    age: Number(s.age),
    biomarker: Number(s.biomarker),
    diagnosisCode: Number(s.diagnosisCode),
    salt: String(s.salt),
  };
  if (Object.hasOwn(s, 'sex')) {
    Object.assign(data, {
      sex: String(s.sex || ''),
      region: String(s.region || ''),
      citizenship: String(s.citizenship || ''),
      hba1c: s.hba1c == null ? null : Number(s.hba1c),
      bmi: s.bmi == null ? null : Number(s.bmi),
      pregnant: Boolean(s.pregnant),
      cancer: Boolean(s.cancer),
    });
  }
  return JSON.stringify(data);
}

function eligible(s, t) {
  return (
    s.age >= t.minAge &&
    s.age <= t.maxAge &&
    s.biomarker >= t.minBiomarker &&
    s.biomarker <= t.maxBiomarker &&
    s.diagnosisCode === t.requiredDiagnosis
  );
}

function decodeTransfer(text) {
  const raw = text.trim();
  if (raw.startsWith('{')) return JSON.parse(raw);
  if (!raw.startsWith('aarogyan-vc:')) throw new Error('Not a Aarogyan credential code.');
  let b64 = raw.slice('aarogyan-vc:'.length).replaceAll('-', '+').replaceAll('_', '/');
  while (b64.length % 4) b64 += '=';
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function resolveTransfer(text) {
  const raw = text.trim();
  if (raw.startsWith('aarogyan-claim:')) {
    const token = raw.slice('aarogyan-claim:'.length);
    if (!token) throw new Error('Invalid QR handoff token.');
    const r = await fetch(`${API}/api/hospital/handoffs/${encodeURIComponent(token)}/claim`, {
      method: 'POST',
    });
    const vc = await r.json();
    if (!r.ok) throw new Error(vc.error || 'Could not claim hospital credential.');
    return vc;
  }
  return decodeTransfer(raw);
}

function PrivacyFlowSvg() {
  return (
    <svg
      viewBox="0 0 640 180"
      width="100%"
      height="176"
      role="img"
      aria-label="Encrypted credential blocks moving through a zero-knowledge network shield"
      style={{ display: 'block', background: 'linear-gradient(135deg, #060911 0%, #0d1527 60%, #111830 100%)' }}
    >
      <defs>
        <linearGradient id="argFlowLine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#00F0FF" stopOpacity="0.85" />
          <stop offset="50%" stopColor="#8D4FFF" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#9DF800" stopOpacity="0.9" />
        </linearGradient>
      </defs>
      <g stroke="#253147" strokeWidth="1" opacity="0.45">
        <line x1="0" y1="45" x2="640" y2="45" />
        <line x1="0" y1="90" x2="640" y2="90" />
        <line x1="0" y1="135" x2="640" y2="135" />
        <line x1="160" y1="0" x2="160" y2="180" />
        <line x1="320" y1="0" x2="320" y2="180" />
        <line x1="480" y1="0" x2="480" y2="180" />
      </g>

      <path d="M 122 90 L 270 90" stroke="url(#argFlowLine)" strokeWidth="2.5" strokeDasharray="6 5" />
      <path d="M 370 90 L 518 90" stroke="url(#argFlowLine)" strokeWidth="2.5" strokeDasharray="6 5" />

      {/* Node 1: Hospital Signed VC */}
      <rect x="28" y="48" width="112" height="84" rx="8" fill="#101626" stroke="#00F0FF" strokeOpacity="0.7" />
      <text x="84" y="76" textAnchor="middle" fill="#00F0FF" fontSize="10" fontFamily="monospace">
        01 // ISSUER
      </text>
      <text x="84" y="98" textAnchor="middle" fill="#E2E8F5" fontSize="12" fontWeight="600" fontFamily="sans-serif">
        Signed VC
      </text>
      <text x="84" y="116" textAnchor="middle" fill="#9FB0C9" fontSize="10" fontFamily="monospace">
        ONE_TIME_QR
      </text>

      {/* Node 2: ZK Shield */}
      <polygon
        points="320,26 374,48 374,94 320,152 266,94 266,48"
        fill="#161E31"
        stroke="#8D4FFF"
        strokeWidth="2"
      />
      <text x="320" y="76" textAnchor="middle" fill="#D2BBFF" fontSize="10" fontFamily="monospace">
        LOCAL_VAULT
      </text>
      <text x="320" y="96" textAnchor="middle" fill="#DBFCFF" fontSize="13" fontWeight="700" fontFamily="sans-serif">
        ZK PROVER
      </text>
      <text x="320" y="116" textAnchor="middle" fill="#9DF800" fontSize="10" fontFamily="monospace">
        ZERO_PII_OUT
      </text>

      {/* Node 3: Anonymous Match */}
      <rect x="500" y="48" width="112" height="84" rx="8" fill="#101626" stroke="#9DF800" strokeOpacity="0.7" />
      <text x="556" y="76" textAnchor="middle" fill="#9DF800" fontSize="10" fontFamily="monospace">
        03 // PROOF
      </text>
      <text x="556" y="98" textAnchor="middle" fill="#E2E8F5" fontSize="12" fontWeight="600" fontFamily="sans-serif">
        Verified Match
      </text>
      <text x="556" y="116" textAnchor="middle" fill="#9FB0C9" fontSize="10" fontFamily="monospace">
        COMMITMENT
      </text>
    </svg>
  );
}

function App() {
  const [trials, setTrials] = useState([]);
  const [trialId, setTrialId] = useState('');
  const [credential, setCredential] = useState(null);
  const [registryStatus, setRegistryStatus] = useState(null);
  const [pin, setPin] = useState('1234');
  const [status, setStatus] = useState('');
  const [statusTone, setStatusTone] = useState('info');
  const [proofBundle, setProofBundle] = useState(null);
  const [proofStage, setProofStage] = useState('idle'); // idle | generating | ready | not_eligible | submitted
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [hasSavedVault, setHasSavedVault] = useState(() => Boolean(localStorage.getItem(STORE)));
  const [activeTab, setActiveTab] = useState('vault');
  const scannerRef = useRef(null);

  function notify(msg, tone = 'info') {
    setStatus(msg);
    setStatusTone(tone);
  }

  useEffect(() => {
    fetch(`${API}/api/trials`)
      .then((r) => r.json())
      .then((x) => {
        setTrials(x);
        if (x[0]) setTrialId(String(x[0].id));
      })
      .catch((e) => notify(e.message, 'error'));
    return () => {
      void stopScan();
    };
  }, []);

  const trial = trials.find((t) => String(t.id) === String(trialId));

  async function verifyAndLoad(vc) {
    if (!vc?.credentialSubject || !vc?.proof) throw new Error('Invalid credential format.');
    const recovered = verifyMessage(vc.proof.payloadHash, vc.proof.signature);
    const calculated = keccak256(toUtf8Bytes(canonical(vc.credentialSubject)));
    if (
      recovered.toLowerCase() !== vc.proof.verificationMethod.toLowerCase() ||
      calculated !== vc.proof.payloadHash
    ) {
      throw new Error('Hospital credential signature validation failed.');
    }
    if (vc.validUntil && new Date(vc.validUntil).getTime() <= Date.now()) {
      setRegistryStatus('EXPIRED');
      throw new Error('Hospital credential has expired.');
    }
    const id = vc.credentialSubject.credentialId;
    let resolvedVc = vc;
    if (id) {
      const r = await fetch(`${API}/api/credentials/${encodeURIComponent(id)}/status`);
      const x = await r.json();
      if (!r.ok) throw new Error(x.error || 'Credential status could not be verified.');
      setRegistryStatus(x.status);
      if (x.status !== 'ACTIVE') throw new Error(`Credential status is ${x.status}.`);
      if (
        vc.issuerOrganizationId &&
        x.issuerOrganizationId &&
        String(vc.issuerOrganizationId) !== String(x.issuerOrganizationId)
      ) {
        throw new Error('Credential issuer organization does not match the registry.');
      }
      if (vc.issuerName && x.issuerName && String(vc.issuerName) !== String(x.issuerName)) {
        throw new Error('Credential issuer name does not match the registry.');
      }
      resolvedVc = {
        ...vc,
        issuerName: x.issuerName || vc.issuerName || 'Unknown hospital',
        issuerOrganizationId: x.issuerOrganizationId || vc.issuerOrganizationId || null,
        issuerHospitalId: x.issuerHospitalId || vc.issuerHospitalId || null,
      };
    } else {
      setRegistryStatus('ACTIVE');
    }
    setCredential(resolvedVc);
    setProofBundle(null);
    setProofStage('idle');
    setShowImport(false);
    notify(`Hospital signature and status verified. Credential ${id || ''} loaded locally.`, 'success');
  }

  async function refreshCredentialStatus() {
    const id = credential?.credentialSubject?.credentialId;
    if (!id) return;
    try {
      const r = await fetch(`${API}/api/credentials/${encodeURIComponent(id)}/status`);
      const x = await r.json();
      if (!r.ok) throw new Error(x.error || 'Could not query registry status.');
      const expired = credential.validUntil && new Date(credential.validUntil).getTime() <= Date.now();
      const effectiveStatus = expired ? 'EXPIRED' : x.status;
      setRegistryStatus(effectiveStatus);
      notify(`Registry status checked: ${effectiveStatus}.`, effectiveStatus === 'ACTIVE' ? 'success' : 'error');
    } catch (e) {
      notify(e.message, 'error');
    }
  }

  async function loadDemo() {
    try {
      const subject = { age: 42, biomarker: 110, diagnosisCode: 101 };
      const r = await fetch(`${API}/api/issuer/demo-credential`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subject),
      });
      const vc = await r.json();
      if (!r.ok) throw new Error(vc.error || 'Credential issue failed');
      await verifyAndLoad(vc);
    } catch (e) {
      notify(e.message, 'error');
    }
  }

  async function importCredential() {
    try {
      await verifyAndLoad(await resolveTransfer(importText));
      setImportText('');
    } catch (e) {
      notify(`Import failed: ${e.message}`, 'error');
    }
  }

  async function save() {
    if (!credential) return notify('Load a credential first.', 'error');
    localStorage.setItem(STORE, JSON.stringify(await encryptJson(credential, pin)));
    setHasSavedVault(true);
    setCredential(null);
    setProofBundle(null);
    setProofStage('idle');
    setRegistryStatus(null);
    notify('Credential encrypted locally. Raw fields were not sent to the research portal or blockchain.', 'success');
  }

  async function unlock() {
    try {
      const b = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (!b) return notify('No saved credential found in this browser.', 'error');
      const vc = await decryptJson(b, pin);
      await verifyAndLoad(vc);
    } catch (e) {
      notify(`Could not unlock credential: ${e.message}`, 'error');
    }
  }

  async function stopScan() {
    const scanner = scannerRef.current;
    scannerRef.current = null;
    if (scanner) {
      try {
        if (scanner.isScanning) await scanner.stop();
      } catch {}
      try {
        scanner.clear();
      } catch {}
    }
    setScanning(false);
  }

  async function startScan() {
    if (!window.isSecureContext) {
      return notify(
        'Camera scanning needs HTTPS on mobile. Open the Patient Wallet through your HTTPS tunnel, then try again.',
        'error'
      );
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      return notify(
        'Camera access is unavailable in this browser. Paste the transfer code or import JSON instead.',
        'error'
      );
    }
    await stopScan();
    setScanning(true);
    setActiveTab('scan');
    notify('Starting camera… Allow camera permission when Chrome asks.', 'info');
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      const scanner = new Html5Qrcode('aarogyan-qr-reader', false);
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 }, aspectRatio: 1 },
        async (decodedText) => {
          try {
            notify('QR detected. Claiming signed hospital credential…', 'info');
            const vc = await resolveTransfer(decodedText);
            await stopScan();
            await verifyAndLoad(vc);
            notify('Hospital QR scanned. Credential signature and status verified.', 'success');
          } catch (e) {
            await stopScan();
            notify(`QR read, but credential import failed: ${e.message}`, 'error');
          }
        },
        () => {}
      );
      notify('Camera ready. Point it at the Hospital Portal QR code.', 'info');
    } catch (e) {
      await stopScan();
      const name = e?.name || '';
      const msg = String(e?.message || e || 'Unknown camera error');
      if (name === 'NotAllowedError' || /permission|denied/i.test(msg)) {
        notify('Camera permission was denied. In Chrome, allow Camera for this HTTPS site and try again.', 'error');
      } else if (name === 'NotFoundError' || /not found|no camera/i.test(msg)) {
        notify('No usable camera was found on this device.', 'error');
      } else {
        notify(`Camera scan failed: ${msg}`, 'error');
      }
    }
  }

  async function prove() {
    if (!credential || !trial) return notify('Unlock/import a credential and choose a trial.', 'error');
    try {
      await verifyAndLoad(credential);
    } catch (e) {
      return notify(e.message, 'error');
    }
    const s = credential.credentialSubject;
    if (!eligible(s, trial)) {
      setProofBundle(null);
      setProofStage('not_eligible');
      return notify('Not eligible for this trial. No proof submitted.', 'error');
    }
    const ephemeral = Wallet.createRandom().address;
    if (ZK_ENABLED) {
      setProofStage('generating');
      notify('Generating zero-knowledge proof locally…', 'info');
      try {
        const input = {
          age: s.age,
          biomarker: s.biomarker,
          diagnosisCode: s.diagnosisCode,
          salt: s.salt,
          minAge: trial.minAge,
          maxAge: trial.maxAge,
          minBiomarker: trial.minBiomarker,
          maxBiomarker: trial.maxBiomarker,
          requiredDiagnosis: trial.requiredDiagnosis,
          trialId: trial.id,
        };
        const { proof, publicSignals } = await groth16.fullProve(
          input,
          '/zk/eligibility.wasm',
          '/zk/eligibility_final.zkey'
        );
        setProofBundle({
          trialId: trial.id,
          credentialId: s.credentialId,
          ephemeralPatient: ephemeral,
          proof,
          publicSignals,
          mode: 'zk',
        });
        setProofStage('ready');
        notify('Real Groth16 proof generated locally. Raw clinical inputs stayed in this browser.', 'success');
      } catch (e) {
        setProofStage('idle');
        notify(`ZK generation failed: ${e.message}`, 'error');
      }
    } else {
      const commitment = BigInt(
        '0x' + [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('')
      ).toString();
      setProofBundle({
        trialId: trial.id,
        credentialId: s.credentialId,
        ephemeralPatient: ephemeral,
        proof: { demo: true },
        publicSignals: [
          commitment,
          String(trial.minAge),
          String(trial.maxAge),
          String(trial.minBiomarker),
          String(trial.maxBiomarker),
          String(trial.requiredDiagnosis),
          String(trial.id),
        ],
        mode: 'demo',
      });
      setProofStage('ready');
      notify(
        'Eligible. Demo proof envelope created locally. Enable VITE_ZK_ENABLED=true for cryptographic verification.',
        'success'
      );
    }
  }

  async function submit() {
    if (!proofBundle) return notify('Generate a proof first.', 'error');
    try {
      const r = await fetch(`${API}/api/matches/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(proofBundle),
      });
      const x = await r.json();
      if (r.ok) {
        setProofStage('submitted');
        notify(`Anonymous match accepted: ${String(x.matchId).slice(0, 24)}…`, 'success');
      } else {
        notify(x.error || 'Submission failed', 'error');
      }
    } catch (e) {
      notify(e.message || 'Submission failed', 'error');
    }
  }

  function jumpToSection(tab, id) {
    setActiveTab(tab);
    if (tab === 'scan' && !scanning) {
      void startScan();
    }
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const proofProgressPct =
    proofStage === 'generating' ? 65 : proofStage === 'ready' || proofStage === 'submitted' ? 100 : 0;

  const proofLabel =
    proofStage === 'generating'
      ? ZK_ENABLED
        ? 'GENERATING_GROTH16_PROOF_LOCALLY...'
        : 'BUILDING_DEMO_PROOF_LOCALLY...'
      : proofStage === 'ready'
      ? ZK_ENABLED
        ? 'GROTH16_PROOF_READY // LOCAL_VERIFIED'
        : 'DEMO_ENVELOPE_READY // NOT_CRYPTOGRAPHIC'
      : proofStage === 'submitted'
      ? 'ANONYMOUS_PROOF_SUBMITTED // MATCH_CONFIRMED'
      : proofStage === 'not_eligible'
      ? 'CRITERIA_NOT_MET // NO_PROOF_GENERATED'
      : 'LOCAL_ZK_CIRCUIT: IDLE';

  const effectiveCredStatus =
    credential?.validUntil && new Date(credential.validUntil).getTime() <= Date.now()
      ? 'EXPIRED'
      : registryStatus || 'ACTIVE';

  return (
    <div className="cyber-shell">
      <div className="ambient-glows" aria-hidden="true">
        <div className="ambient-glow ambient-glow--cyan" />
        <div className="ambient-glow ambient-glow--violet" />
      </div>

      {/* Top Command Bar */}
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-cluster">
            <div className="brand-mark">
              <IconEncrypted size={20} />
            </div>
            <div className="brand-titles">
              <span className="brand-title">AAROGYAN // Patient Wallet</span>
              <span className="brand-sub">
                {credential?.credentialSubject?.credentialId
                  ? `CREDENTIAL: ${credential.credentialSubject.credentialId}`
                  : 'ZK_CLINICAL_TRUST // LOCAL_DEVICE_VAULT'}
              </span>
            </div>
          </div>

          <nav aria-label="Privacy flow steps" className="patient-nav-pills">
            <span className="patient-nav-pill patient-nav-pill--active">01 Patient Wallet</span>
            <span className="patient-nav-pill">02 Local Prover</span>
            <span className="patient-nav-pill">03 Anonymous Match</span>
          </nav>

          <div className="topbar-actions">
            <span
              className={`status-pill ${ZK_ENABLED ? 'status-pill--lime' : 'status-pill--warning'}`}
              role="status"
            >
              <span className="status-dot" />
              {ZK_ENABLED ? 'REAL_ZK_MODE' : 'DEMO_MODE'}
            </span>
            <span className={`status-pill ${credential ? 'status-pill--cyan' : ''}`}>
              {credential ? 'VAULT_UNLOCKED' : hasSavedVault ? 'VAULT_ENCRYPTED' : 'NO_SAVED_VAULT'}
            </span>
          </div>
        </div>
      </header>

      <main className="page-main">
        {status && (
          <div
            className={`callout-banner callout-banner--${
              statusTone === 'error' ? 'error' : statusTone === 'success' ? 'success' : 'cyan'
            }`}
            role="status"
          >
            <IconInfo size={17} />
            <span style={{ flex: 1 }}>{status}</span>
            <button type="button" className="btn btn--sm" onClick={() => setStatus('')}>
              Dismiss
            </button>
          </div>
        )}

        {!credential ? (
          /* Onboarding / Unlock & Import Screen (patient_signin.html) */
          <div className="patient-signin-grid">
            {/* Left: Privacy Journey & Cryptographic Architecture */}
            <section className="patient-story-col" id="trials-section">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
                <span className="status-pill status-pill--cyan">
                  <IconShieldLock size={14} />
                  ZERO-KNOWLEDGE CLINICAL MATCHING
                </span>
                <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                  {trials.length} OPEN {trials.length === 1 ? 'TRIAL' : 'TRIALS'} AVAILABLE
                </span>
              </div>

              <h1 className="display-hero">Prove trial eligibility without exposing your medical record.</h1>

              <p className="body-muted" style={{ fontSize: '15.5px', maxWidth: '62ch' }}>
                AAROGYAN separates clinical verification from patient identity. Your hospital signs your credential
                once; your device stores it encrypted and generates an anonymous cryptographic proof for researchers.
              </p>

              <div className="hero-diagram-card">
                <PrivacyFlowSvg />
                <div className="scan-overlay" />
                <div className="hero-diagram-footer">
                  <span className="mono-sm" style={{ color: 'var(--accent-cyan)' }}>
                    CRYPTOGRAPHIC_DATA_FLOW // NO_PII_TRANSIT
                  </span>
                  <span className="mono-sm" style={{ color: ZK_ENABLED ? 'var(--accent-lime)' : 'var(--warning)' }}>
                    {ZK_ENABLED ? 'AES-256-GCM + GROTH16' : 'AES-256-GCM + DEMO_ENVELOPE'}
                  </span>
                </div>
              </div>

              <div className="journey-grid">
                <div className="journey-step">
                  <span className="mono-sm" style={{ color: 'var(--accent-cyan)' }}>
                    01 // HOSPITAL
                  </span>
                  <h2>Signs Credential</h2>
                  <p>Verifies labs and issues a one-time encrypted QR or claim token.</p>
                </div>
                <div className="journey-step journey-step--active">
                  <span className="mono-sm" style={{ color: 'var(--accent-cyan)' }}>
                    02 // PATIENT DEVICE
                  </span>
                  <h2>Stores Privately</h2>
                  <p>AES-256-GCM encrypted local vault. Zero cloud raw clinical data.</p>
                </div>
                <div className="journey-step">
                  <span className="mono-sm" style={{ color: 'var(--accent-lime)' }}>
                    03 // LOCAL PROVER
                  </span>
                  <h2>Generates Proof</h2>
                  <p>Checks trial eligibility locally on your device in seconds.</p>
                </div>
                <div className="journey-step">
                  <span className="mono-sm" style={{ color: 'var(--accent-lime)' }}>
                    04 // RESEARCHER
                  </span>
                  <h2>Anonymous Match</h2>
                  <p>Receives ephemeral commitment hash &amp; verified status only.</p>
                </div>
              </div>
            </section>

            {/* Right: Glassmorphic Wallet Access, QR Scanner & Import Panel */}
            <section className="patient-wallet-col" id="vault-section">
              <div className="surface-card surface-card--glass surface-card--cyan">
                <div className="card-header card-header--divided">
                  <div>
                    <span className="eyebrow-mono">PORTAL_01 // PATIENT_WALLET</span>
                    <h2 className="headline-md">Unlock or Import Credential</h2>
                  </div>
                  <IconKey size={22} />
                </div>

                <div className="callout-banner callout-banner--lime">
                  <IconEncrypted size={18} />
                  <div>
                    <strong style={{ color: 'var(--secondary)', display: 'block', fontSize: '12.5px' }}>
                      Stored encrypted on this device
                    </strong>
                    <span style={{ fontSize: '12px' }}>
                      Your local PIN derives an AES-256-GCM key via PBKDF2. Never transmitted.
                    </span>
                  </div>
                </div>

                {!ZK_ENABLED && (
                  <div className="callout-banner callout-banner--warning">
                    <IconInfo size={17} />
                    <span style={{ fontSize: '12px' }}>
                      <strong>Demo Mode active:</strong> local proofs use a simulated demo envelope unless{' '}
                      <code>VITE_ZK_ENABLED=true</code>.
                    </span>
                  </div>
                )}

                {/* Quick QR Scan & Demo Credential */}
                <div className="quick-action-grid" id="scan-section">
                  <button type="button" className="quick-tile quick-tile--primary" onClick={startScan}>
                    <IconQrScanner size={22} />
                    <span>Scan Hospital QR</span>
                  </button>
                  <button type="button" className="quick-tile quick-tile--secondary" onClick={loadDemo}>
                    <IconMemory size={22} />
                    <span>Load Demo Credential</span>
                  </button>
                </div>

                {scanning && (
                  <div className="scanner-box">
                    <div id="aarogyan-qr-reader" />
                    <p className="field-hint" style={{ margin: 0 }}>
                      Use the rear camera and keep the full hospital QR inside the square.
                    </p>
                    <button type="button" className="btn btn--danger-soft btn--full" onClick={() => void stopScan()}>
                      Stop Camera
                    </button>
                  </div>
                )}

                {/* Local Wallet Unlock */}
                <div className="form-stack" style={{ paddingTop: '6px', borderTop: '1px solid var(--outline-variant)' }}>
                  <label className="field-group">
                    <span className="field-label">Local Wallet PIN / Passphrase</span>
                    <div className="input-icon-wrap">
                      <span className="input-icon">
                        <IconFingerprint size={17} />
                      </span>
                      <input
                        className="input-control input-control--mono input-control--with-icon"
                        type="password"
                        autoComplete="current-password"
                        value={pin}
                        onChange={(e) => setPin(e.target.value)}
                      />
                    </div>
                    <span className="field-hint">
                      {hasSavedVault
                        ? 'Encrypted credential detected in this browser. Enter PIN to unlock.'
                        : 'Used to encrypt or unlock your credential locally.'}
                    </span>
                  </label>

                  <button type="button" className="btn btn--cyan btn--lg btn--full" onClick={unlock}>
                    <IconLockOpen size={18} />
                    Unlock Local Wallet
                  </button>
                </div>

                {/* Manual Transfer Code / JSON Import */}
                <div className="form-stack" style={{ paddingTop: '10px', borderTop: '1px solid var(--outline-variant)' }}>
                  <label className="field-group">
                    <span className="field-label">Import Transfer Code / Credential JSON</span>
                    <textarea
                      className="input-control input-control--mono"
                      rows={3}
                      value={importText}
                      onChange={(e) => setImportText(e.target.value)}
                      placeholder="aarogyan-claim:… or aarogyan-vc:… or paste credential JSON"
                    />
                  </label>

                  <button type="button" className="btn btn--full" onClick={importCredential}>
                    <IconPin size={17} />
                    Verify &amp; Import Credential
                  </button>
                </div>

                <div
                  style={{
                    paddingTop: '10px',
                    borderTop: '1px solid var(--outline-variant)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '10px',
                    color: 'var(--on-surface-variant)',
                  }}
                >
                  <span className="mono-sm">PROOF_ENGINE: {ZK_ENABLED ? 'WASM_GROTH16' : 'DEMO_ENVELOPE'}</span>
                  <span className="mono-sm" style={{ color: 'var(--accent-cyan)' }}>
                    OFFLINE_VAULT_CAPABLE
                  </span>
                </div>
              </div>
            </section>
          </div>
        ) : (
          /* Active Vault & Local ZK Proof Workspace (patient_vault.html) */
          <div className="patient-vault-grid">
            {/* Left Column: Device Vault, Quick Scan/Import & Credential Card */}
            <section className="vault-col" id="vault-section">
              <div className="trust-banner">
                <div className="trust-shield-box">
                  <IconEncrypted size={24} />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <strong style={{ color: 'var(--primary)', fontSize: '14px' }}>
                    Stored encrypted on this device
                  </strong>
                  <span className="body-muted" style={{ fontSize: '12.5px' }}>
                    Proofs are generated locally. Raw clinical data never leaves your device.
                  </span>
                </div>
              </div>

              <div className="quick-action-grid" id="scan-section">
                <button type="button" className="quick-tile quick-tile--primary" onClick={startScan}>
                  <IconQrScanner size={22} />
                  <span>Scan Hospital QR</span>
                </button>
                <button
                  type="button"
                  className="quick-tile quick-tile--secondary"
                  onClick={() => setShowImport((v) => !v)}
                >
                  <IconPin size={22} />
                  <span>{showImport ? 'Hide Import' : 'Import Code / JSON'}</span>
                </button>
              </div>

              {scanning && (
                <div className="scanner-box">
                  <div id="aarogyan-qr-reader" />
                  <p className="field-hint" style={{ margin: 0 }}>
                    Use the rear camera and keep the full hospital QR inside the square.
                  </p>
                  <button type="button" className="btn btn--danger-soft btn--full" onClick={() => void stopScan()}>
                    Stop Camera
                  </button>
                </div>
              )}

              {showImport && (
                <div className="surface-card surface-card--low">
                  <label className="field-group">
                    <span className="field-label">Transfer Code / Credential JSON</span>
                    <textarea
                      className="input-control input-control--mono"
                      rows={3}
                      value={importText}
                      onChange={(e) => setImportText(e.target.value)}
                      placeholder="aarogyan-claim:… or aarogyan-vc:… or paste credential JSON"
                    />
                  </label>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn--cyan" style={{ flex: 1 }} onClick={importCredential}>
                      Verify &amp; Import
                    </button>
                    <button type="button" className="btn" onClick={loadDemo}>
                      Load Demo
                    </button>
                  </div>
                </div>
              )}

              {/* Credential Status & Sealed Clinical Attributes */}
              <article className="surface-card surface-card--low">
                <div className="card-header">
                  <div>
                    <span className="eyebrow-mono" style={{ color: 'var(--on-surface-variant)' }}>
                      CREDENTIAL_STATUS // LOCAL_ONLY
                    </span>
                    <h2 className="headline-sm" style={{ marginTop: '4px' }}>
                      {credential.issuerName || credential.issuer?.name || credential.issuer || 'Unknown hospital'}
                    </h2>
                    <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                      ID: {credential.credentialSubject.credentialId}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span
                      className={`status-pill ${
                        effectiveCredStatus === 'ACTIVE'
                          ? 'status-pill--success'
                          : effectiveCredStatus === 'EXPIRED'
                          ? 'status-pill--warning'
                          : 'status-pill--error'
                      }`}
                    >
                      {effectiveCredStatus}
                    </span>
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={refreshCredentialStatus}
                      title="Verify status against Trust Registry"
                    >
                      <IconRefresh size={14} />
                    </button>
                  </div>
                </div>

                <p className="body-muted" style={{ fontSize: '12.5px' }}>
                  Signature verified against Trust Registry. Clinical fields below remain sealed on this device.
                </p>

                <div className="credential-attrs">
                  <div className="cred-attr">
                    <span className="cred-attr-k">Patient</span>
                    <span className="cred-attr-v">{credential.credentialSubject.patientName}</span>
                  </div>
                  <div className="cred-attr">
                    <span className="cred-attr-k">Age</span>
                    <span className="cred-attr-v tabular-nums">{credential.credentialSubject.age}</span>
                  </div>
                  <div className="cred-attr">
                    <span className="cred-attr-k">Biomarker</span>
                    <span className="cred-attr-v tabular-nums">{credential.credentialSubject.biomarker}</span>
                  </div>
                  <div className="cred-attr">
                    <span className="cred-attr-k">Diagnosis Code</span>
                    <span className="cred-attr-v tabular-nums">{credential.credentialSubject.diagnosisCode}</span>
                  </div>
                  {Object.hasOwn(credential.credentialSubject, 'sex') && (
                    <>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Sex</span>
                        <span className="cred-attr-v">{credential.credentialSubject.sex || 'Not provided'}</span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Region</span>
                        <span className="cred-attr-v">{credential.credentialSubject.region || 'Not provided'}</span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Citizenship</span>
                        <span className="cred-attr-v">
                          {credential.credentialSubject.citizenship || 'Not provided'}
                        </span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">HbA1c</span>
                        <span className="cred-attr-v tabular-nums">
                          {credential.credentialSubject.hba1c ?? 'Not provided'}
                        </span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">BMI</span>
                        <span className="cred-attr-v tabular-nums">
                          {credential.credentialSubject.bmi ?? 'Not provided'}
                        </span>
                      </div>
                      <div className="cred-attr">
                        <span className="cred-attr-k">Flags</span>
                        <span className="cred-attr-v">
                          Pregnant: {credential.credentialSubject.pregnant ? 'Yes' : 'No'} · Cancer:{' '}
                          {credential.credentialSubject.cancer ? 'Yes' : 'No'}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {credential.validUntil && (
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      paddingTop: '10px',
                      borderTop: '1px solid var(--outline-variant)',
                    }}
                  >
                    <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                      SIG: ETHEREUM_PERSONAL_2026
                    </span>
                    <span className="mono-sm tabular-nums" style={{ color: 'var(--accent-cyan)' }}>
                      EXP: {new Date(credential.validUntil).toLocaleDateString()}
                    </span>
                  </div>
                )}

                {/* Encrypt & Save to Device */}
                <div
                  className="form-stack"
                  style={{ paddingTop: '12px', borderTop: '1px solid var(--outline-variant)' }}
                >
                  <label className="field-group">
                    <span className="field-label">Local Wallet PIN (Encrypt &amp; Lock)</span>
                    <input
                      className="input-control input-control--mono"
                      type="password"
                      value={pin}
                      onChange={(e) => setPin(e.target.value)}
                    />
                  </label>
                  <button type="button" className="btn btn--full" onClick={save}>
                    <IconLock size={16} />
                    Encrypt &amp; Save to Device
                  </button>
                </div>
              </article>
            </section>

            {/* Right Column: Available Trials & Local ZK Proof */}
            <section className="vault-col" id="trials-section">
              <div className="card-header" style={{ alignItems: 'center' }}>
                <h2 className="headline-sm">Available Trials</h2>
                <span className="mono-sm" style={{ color: 'var(--accent-lime)' }}>
                  PROOF GENERATED LOCALLY
                </span>
              </div>

              {!ZK_ENABLED && (
                <div className="callout-banner callout-banner--warning">
                  <IconInfo size={17} />
                  <span style={{ fontSize: '12.5px' }}>
                    <strong>Demo Mode:</strong> eligibility is evaluated locally using a demo proof envelope. Set{' '}
                    <code>VITE_ZK_ENABLED=true</code> for real Groth16 proof generation.
                  </span>
                </div>
              )}

              <article className="surface-card">
                <label className="field-group">
                  <span className="field-label">Select Clinical Trial</span>
                  <select
                    className="input-control"
                    value={trialId}
                    onChange={(e) => {
                      setTrialId(e.target.value);
                      setProofBundle(null);
                      setProofStage('idle');
                    }}
                  >
                    {trials.length === 0 && <option value="">No open trials available</option>}
                    {trials.map((t) => (
                      <option key={t.id} value={t.id}>
                        #{t.id} — {t.title}
                      </option>
                    ))}
                  </select>
                </label>

                {trial && (
                  <>
                    <div className="card-header">
                      <div>
                        <span className="eyebrow-mono">TRIAL #{trial.id}</span>
                        <h3 className="headline-sm" style={{ marginTop: '2px' }}>
                          {trial.title}
                        </h3>
                        <span className="mono-sm" style={{ color: 'var(--on-surface-variant)' }}>
                          SPONSOR: {trial.sponsor}
                        </span>
                      </div>
                      <span className="status-pill status-pill--cyan">{trial.status || 'OPEN'}</span>
                    </div>

                    <div className="criteria-pills">
                      <div className="criteria-pill">
                        <span className="cred-attr-k">Age Range</span>
                        <span className="cred-attr-v tabular-nums">
                          {trial.minAge}–{trial.maxAge}
                        </span>
                      </div>
                      <div className="criteria-pill">
                        <span className="cred-attr-k">Biomarker</span>
                        <span className="cred-attr-v tabular-nums">
                          {trial.minBiomarker}–{trial.maxBiomarker}
                        </span>
                      </div>
                      <div className="criteria-pill">
                        <span className="cred-attr-k">Diagnosis</span>
                        <span className="cred-attr-v tabular-nums">{trial.requiredDiagnosis}</span>
                      </div>
                    </div>
                  </>
                )}

                {/* Proof Generation Progress Box */}
                <div className="proof-progress-box">
                  <div className="proof-progress-header">
                    <span
                      className="mono-sm"
                      style={{
                        color:
                          proofStage === 'ready' || proofStage === 'submitted'
                            ? 'var(--accent-lime)'
                            : proofStage === 'not_eligible'
                            ? 'var(--error)'
                            : 'var(--on-surface-variant)',
                      }}
                    >
                      {proofLabel}
                    </span>
                    <span className="mono-sm tabular-nums" style={{ color: 'var(--accent-cyan)' }}>
                      {proofProgressPct}%
                    </span>
                  </div>
                  <div className="proof-track">
                    <div
                      className={`proof-bar ${proofStage === 'not_eligible' ? 'proof-bar--error' : ''}`}
                      style={{ width: `${proofProgressPct}%` }}
                    />
                  </div>
                </div>

                <div className="form-stack">
                  <button
                    type="button"
                    className="btn btn--lime btn--lg btn--full"
                    onClick={prove}
                    disabled={!trial || proofStage === 'generating'}
                  >
                    <IconMemory size={18} />
                    {proofStage === 'generating' ? 'Generating Local Proof…' : 'Check Eligibility Locally'}
                  </button>

                  <button
                    type="button"
                    className="btn btn--cyan btn--lg btn--full"
                    disabled={!proofBundle}
                    onClick={submit}
                  >
                    <IconCheckCircle size={18} />
                    {proofStage === 'submitted' ? 'Anonymous Proof Submitted' : 'Submit Anonymous Proof'}
                  </button>
                </div>
              </article>
            </section>
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation (patient_vault.html) */}
      <nav aria-label="Wallet navigation" className="mobile-bottom-nav">
        <button
          type="button"
          className={`mobile-nav-btn ${activeTab === 'vault' ? 'mobile-nav-btn--active' : ''}`}
          onClick={() => jumpToSection('vault', 'vault-section')}
        >
          <IconWallet size={19} />
          <span>VAULT</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${activeTab === 'scan' ? 'mobile-nav-btn--active' : ''}`}
          onClick={() => jumpToSection('scan', 'scan-section')}
        >
          <IconQrScanner size={19} />
          <span>SCAN_QR</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${activeTab === 'trials' ? 'mobile-nav-btn--active' : ''}`}
          onClick={() => jumpToSection('trials', 'trials-section')}
        >
          <IconScience size={19} />
          <span>TRIALS</span>
        </button>
      </nav>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

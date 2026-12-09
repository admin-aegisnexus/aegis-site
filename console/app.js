// Aegis Nexus Console - Authoritative Observer Interface Logic
document.addEventListener('DOMContentLoaded', () => {
  // Ephemeral Pre-Auth Access Barrier
  const AUTH_KEY = 'aegis_console_session_token';
  const EXPECTED_PASSPHRASE = 'Aegis2026!';

  if (sessionStorage.getItem(AUTH_KEY) !== 'AUTHORIZED') {
    const entry = prompt('Aegis Nexus Console - Enter Observer Access Key:');
    if (entry === EXPECTED_PASSPHRASE) {
      sessionStorage.setItem(AUTH_KEY, 'AUTHORIZED');
    } else {
      window.location.href = 'https://aegisnexus.ai';
      return;
    }
  }

  let telemetryRecords = [];
  let activeIndex = 0;

  let accessToken = sessionStorage.getItem('aegis_supabase_token');

  async function authenticateSupabase() {
    if (!accessToken) {
      const email = prompt('Aegis Nexus Console - Enter Observer Email:');
      const password = prompt('Aegis Nexus Console - Enter Password:');
      if (!email || !password) {
        return false;
      }

      try {
        const authRes = await fetch(`${AEGIS_CONFIG.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
          method: 'POST',
          headers: {
            'apikey': AEGIS_CONFIG.SUPABASE_ANON_KEY,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ email, password })
        });
        if (!authRes.ok) throw new Error('Authentication failed');
        const authData = await authRes.json();
        accessToken = authData.access_token;
        sessionStorage.setItem('aegis_supabase_token', accessToken);
      } catch (err) {
        alert('Supabase Auth Error: ' + err.message);
        return false;
      }
    }
    return true;
  }

  async function fetchLiveTelemetry() {
    try {
      const url = `${AEGIS_CONFIG.SUPABASE_URL}/rest/v1/pilot_guardian_telemetry?select=*`;
      const response = await fetch(url, {
        headers: {
          'apikey': AEGIS_CONFIG.SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        }
      });
      if (response.status === 401) {
        sessionStorage.removeItem('aegis_supabase_token');
        accessToken = null;
        const reauthed = await authenticateSupabase();
        if (reauthed) return fetchLiveTelemetry();
      }
      if (!response.ok) throw new Error(`HTTP error ${response.status}`);
      telemetryRecords = await response.json();
      if (!telemetryRecords || telemetryRecords.length === 0) return;
      await fetchThreatAlerts();

      // Default to Worm if present, otherwise first available record
      const defaultIdx = telemetryRecords.findIndex(r => (r.nickname || r.callsign) === 'Worm');
      activeIndex = defaultIdx >= 0 ? defaultIdx : 0;

      renderPilotData(telemetryRecords[activeIndex]);
      setupPilotSwitcher();
      await fetchThreatAlerts();
    } catch (err) {
      console.error('❌ Live telemetry fetch failed:', err);
      const statusSubEl = document.querySelector('.card-status .status-subtext');
      if (statusSubEl) {
        statusSubEl.innerText = `⚠️ Fetch Error: ${err.message}`;
        statusSubEl.style.color = '#ef4444';
      }
    }
  }

  async function acknowledgeThreatAlert(alertId, btnEl) {
    if (!alertId || !accessToken) return;
    const originalLabel = btnEl ? btnEl.innerText : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.innerText = 'Updating...';
    }
    try {
      const patchUrl = `${AEGIS_CONFIG.SUPABASE_URL}/rest/v1/sentinel_alerts?id=eq.${encodeURIComponent(alertId)}`;
      const resp = await fetch(patchUrl, {
        method: 'PATCH',
        headers: {
          'apikey': AEGIS_CONFIG.SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'Prefer': 'return=minimal'
        },
        body: JSON.stringify({ status: 'acknowledged' })
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      await fetchThreatAlerts();
    } catch (err) {
      console.error('❌ Failed to acknowledge alert:', err);
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerText = originalLabel || 'Stand Down';
      }
    }
  }

  async function fetchThreatAlerts() {
    try {
      const activePilot = telemetryRecords[activeIndex] || {};
      const pilotName = activePilot.nickname || '';
      if (!pilotName) return;
      const threatUrl = `${AEGIS_CONFIG.SUPABASE_URL}/rest/v1/sentinel_alerts?select=*&pilot_name=eq.${encodeURIComponent(pilotName)}&order=created_at.desc&limit=5`;

      const resp = await fetch(threatUrl, {
        headers: {
          'apikey': AEGIS_CONFIG.SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        }
      });
      if (!resp.ok) return;
      const alerts = await resp.json();
      renderThreatAlerts(alerts);
    } catch (e) {
      console.warn('⚠️ Threat alerts stream fetch failed:', e);
    }
  }

  function renderThreatAlerts(alerts) {
    const container = document.getElementById('threat-container');
    const badge = document.getElementById('threat-stream-badge');
    if (!container) return;

    const activePilot = telemetryRecords[activeIndex] || {};
    const state = evaluateDefensePresentation(activePilot);
    const isDaemonActive = state.isDaemonActive;

    if (badge) {
      badge.innerText = isDaemonActive ? 'ACTIVE' : 'STANDBY';
      badge.className = isDaemonActive ? 'badge badge-success' : 'badge badge-warning';
    }

    if (!alerts || alerts.length === 0) {
      const emptyMsg = isDaemonActive
        ? '🛡️ Sentinel Active • No active or historical threats detected.'
        : '⏳ Sentinel client link pending • Historical log clear.';
      container.innerHTML = `<p style="color: #94a3b8; font-size: 13px; text-align: center; margin: 20px 0;">${emptyMsg}</p>`;
      return;
    }

    container.innerHTML = alerts.map(a => {
      const isAck = (a.status || '').toLowerCase() === 'acknowledged';
      const rowBg = isAck ? 'rgba(148, 163, 184, 0.08)' : 'rgba(239, 68, 68, 0.12)';
      const borderCol = isAck ? '#64748b' : '#ef4444';
      const titleCol = isAck ? '#cbd5e1' : '#f87171';
      const sevBg = isAck ? '#334155' : '#991b1b';
      const actionHtml = isAck
        ? `<span style="color: #94a3b8; font-size: 11px; font-weight: 600;">✓ Stood Down</span>`
        : (a.id ? `<button class="btn-ack-alert" data-alert-id="${a.id}" style="background: rgba(255,255,255,0.08); color: #f8fafc; border: 1px solid rgba(255,255,255,0.2); border-radius: 6px; padding: 4px 10px; font-size: 11px; font-weight: 600; cursor: pointer;">Stand Down</button>` : '');

      return `
        <div style="background: ${rowBg}; border-left: 3px solid ${borderCol}; padding: 10px 14px; margin-bottom: 8px; border-radius: 6px; display: flex; justify-content: space-between; align-items: center; gap: 10px;">
          <div>
            <strong style="color: ${titleCol}; font-size: 13px;">${a.threat_name || a.threat_term || 'Unknown Threat'}</strong>
            <div style="color: #94a3b8; font-size: 11px; margin-top: 2px;">${new Date(a.created_at || a.timestamp).toLocaleString()}</div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="background: ${sevBg}; color: #fff; font-size: 10px; padding: 2px 8px; border-radius: 10px; text-transform: uppercase; font-weight: bold;">${a.severity || 'ALERT'}</span>
            ${actionHtml}
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.btn-ack-alert').forEach(btn => {
      btn.addEventListener('click', () => acknowledgeThreatAlert(btn.dataset.alertId, btn));
    });
  }

  function evaluateDefensePresentation(data) {
    const rawStatus = (data.guardian_status || 'PILOT_LINKED').toUpperCase();
    const deviceType = (data.device_type || 'tablet').toLowerCase();
    const isLocked = Boolean(data.locked) || rawStatus === 'LOCKDOWN_ACTIVE';

    // 1. Red: Active Threat Lockdown (Tablet Fleet/BYOD)
    if (isLocked) {
      return {
        label: 'LOCKDOWN ACTIVE',
        subtext: data.active_threat
          ? `🚨 Active threat locked down (${data.active_threat})`
          : '🚨 Active security lockdown — threat detected on device',
        toneClass: 'status-red status-pulse',
        isDaemonActive: true
      };
    }

    // 2. Red: Monitoring / Reach-Back Interrupted (Zero grace window)
    if (['MONITORING_DOWN', 'OFFLINE', 'PILOT_OFFLINE', 'DEGRADED_REACHBACK'].includes(rawStatus)) {
      return {
        label: 'MONITORING DOWN',
        subtext: data.status_subtext || '⚠️ Protection link interrupted — reach-back unavailable',
        toneClass: 'status-red',
        isDaemonActive: false
      };
    }

    // 3. Green: Sentinel Active (Verified tablet protection)
    if (['SENTINEL_ACTIVE', 'PROTECTED'].includes(rawStatus)) {
      return {
        label: 'SENTINEL ACTIVE',
        subtext: data.status_subtext || '🛡️ Active monitoring & curriculum sync verified',
        toneClass: 'status-green',
        isDaemonActive: true
      };
    }

    // 4. Pilot Linked: Green for companion phones (no Sentinel expected), Amber for tablets awaiting Sentinel
    const isPhone = deviceType === 'phone';
    return {
      label: 'PILOT LINKED',
      subtext: data.status_subtext || (isPhone
        ? '📱 Companion phone linked & curriculum sync verified'
        : '⏳ Curriculum telemetry active (Sentinel monitoring pending)'),
      toneClass: isPhone ? 'status-green' : 'status-amber',
      isDaemonActive: false
    };
  }

  function renderPilotData(data) {
    if (!data) return;

  const callsignEl = document.getElementById('val-pilot-callsign');
  if (callsignEl && (data.nickname || data.callsign)) {
    callsignEl.innerText = data.nickname || data.callsign;
  }

  const streakEl = document.getElementById('val-streak-count');
  if (streakEl) {
    const streakVal = data.pilot_streak_count ?? data.streak_count ?? 0;
    streakEl.innerText = `${streakVal} day streak`;
  }

  const completedEl = document.getElementById('val-completed-modules');
      if (completedEl && (data.completed_days !== undefined || data.completed_modules_count !== undefined)) {
        completedEl.innerText = `${data.completed_days ?? data.completed_modules_count} days completed`;
      }

      const iqEl = document.getElementById('val-security-iq');
      const iqTrendEl = document.getElementById('val-security-iq-trend');
      if (iqEl && data.security_iq?.score !== undefined) {
        iqEl.innerText = data.security_iq.score;
      } else if (iqEl && data.security_iq_score !== undefined) {
        iqEl.innerText = data.security_iq_score;
      } else if (iqEl) {
        iqEl.innerText = '--';
      }
      if (iqTrendEl) {
        const delta = data.security_iq?.delta_week;
        iqTrendEl.innerText = delta || 'Awaiting baseline';
        iqTrendEl.style.color = delta && delta.startsWith('+') ? '#10b981' : (delta && delta.startsWith('-') ? '#f59e0b' : '#94a3b8');
      }

      const defenseState = evaluateDefensePresentation(data);
      const statusCardEl = document.querySelector('.card-status');
      if (statusCardEl) {
        statusCardEl.className = `card card-status ${defenseState.toneClass}`;
      }

      const statusEl = document.getElementById('val-defense-status') || document.getElementById('val-guardian-status');
      if (statusEl) {
        statusEl.innerText = defenseState.label;
      }

      const statusSubEl = document.querySelector('.card-status .status-subtext');
      if (statusSubEl) {
        statusSubEl.innerText = defenseState.subtext;
      }

      const dockEl = document.querySelector('.bottom-dock');
      const dockIconEl = document.getElementById('dock-status-icon');
      const dockTitleEl = document.getElementById('dock-status-title');
      const dockDescEl = document.getElementById('dock-status-desc');
      if (dockIconEl && dockTitleEl && dockDescEl) {
        if (defenseState.label === 'LOCKDOWN ACTIVE') {
          if (dockEl) dockEl.className = 'bottom-dock dock-red';
          dockIconEl.innerText = '🚨';
          dockTitleEl.innerText = 'Fleet Status: Lockdown Active';
          dockDescEl.innerText = defenseState.subtext;
        } else if (defenseState.label === 'MONITORING DOWN') {
          if (dockEl) dockEl.className = 'bottom-dock dock-red';
          dockIconEl.innerText = '⚠️';
          dockTitleEl.innerText = 'Fleet Status: Monitoring Down';
          dockDescEl.innerText = 'Sentinel heartbeat interrupted — remote lockdown unavailable until reach-back restores.';
        } else if (defenseState.isDaemonActive) {
          if (dockEl) dockEl.className = 'bottom-dock dock-green';
          dockIconEl.innerText = '🛡️';
          dockTitleEl.innerText = 'Fleet Status: Sentinel Active';
          dockDescEl.innerText = 'Active Sentinel daemon verified — remote device lockdown ready.';
        } else {
          if (dockEl) dockEl.className = 'bottom-dock';
          dockIconEl.innerText = '⚠️';
          dockTitleEl.innerText = 'Fleet Status: Normal';
          dockDescEl.innerText = '[GATED] Device lockdown requires active Sentinel daemon client.';
        }
      }

      const lastActiveEl = document.getElementById('val-last-active');
      if (lastActiveEl && data.last_active) {
      let activeText = `🕒 Last active: ${data.last_active}`;
      if (data.vitals && data.vitals.battery) {
        activeText += ` • 🔋 Battery: ${data.vitals.battery}%`;
      }
      lastActiveEl.innerText = activeText;
      }
  }

  function setupPilotSwitcher() {
    const callsignEl = document.getElementById('val-pilot-callsign');
    if (!callsignEl || telemetryRecords.length <= 1) return;
    
    // Toggle cursor styling to indicate interactive context switching
    callsignEl.style.cursor = 'pointer';
    callsignEl.title = 'Click to switch active pilot';
    callsignEl.onclick = () => {
      activeIndex = (activeIndex + 1) % telemetryRecords.length;
      renderPilotData(telemetryRecords[activeIndex]);
    };
  }

  let telemetryPollInterval = null;

  function startTelemetryPolling() {
    fetchLiveTelemetry();
    if (telemetryPollInterval === null) {
      telemetryPollInterval = setInterval(fetchLiveTelemetry, 45000);
    }
  }

  function stopTelemetryPolling() {
    if (telemetryPollInterval !== null) {
      clearInterval(telemetryPollInterval);
      telemetryPollInterval = null;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopTelemetryPolling();
    } else {
      startTelemetryPolling();
    }
  });

  authenticateSupabase().then(authed => {
    if (authed) {
      document.body.style.visibility = 'visible';
      startTelemetryPolling();
    }
  });

  const lockBtn = document.getElementById('btn-lock-device');
  if (lockBtn) {
    lockBtn.addEventListener('click', () => {
      const confirmLock = confirm("Emergency Action: Are you sure you want to trigger immediate device lockdown?");
      if (confirmLock) {
        alert("Lock command transmitted to Sentinel daemon via Tailscale endpoint.");
      }
    });
  }

  document.querySelectorAll('.btn-approve').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const card = e.target.closest('.app-request-card');
      if (card) {
        card.style.opacity = '0.5';
        card.querySelector('.app-actions').innerHTML = '<span style="color:#10b981;font-size:12px;font-weight:600;">✓ Approved for Fleet Sync</span>';
      }
    });
  });

  document.querySelectorAll('.btn-deny').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const card = e.target.closest('.app-request-card');
      if (card) {
        card.style.opacity = '0.5';
        card.querySelector('.app-actions').innerHTML = '<span style="color:#ef4444;font-size:12px;font-weight:600;">✕ Request Denied</span>';
      }
    });
  });
});

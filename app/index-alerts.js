const indexAlertState = { config: null, registration: null, loaded: false, busy: false, enabled: false, message: '' };

function indexAlertSupported() {
  return 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator;
}

async function indexAlertRequest(action, subscription) {
  const base = String(window.SH_LIVE_API || '').replace(/\/+$/, '');
  if (!base) throw new Error('backend_unavailable');
  const method = action ? 'POST' : 'GET';
  const options = { method, cache: 'no-store', signal: AbortSignal.timeout(10_000) };
  if (action) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(subscription);
  }
  const response = await fetch(`${base}/v1/index-alerts${action ? '/' + action : ''}`, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'request_failed');
  return result;
}

function indexAlertStatus() {
  const { config, registration, loaded, enabled } = indexAlertState;
  if (!indexAlertSupported()) return '이 브라우저에서는 푸시를 사용할 수 없습니다. iPhone은 Safari에서 홈 화면에 추가한 앱으로 열어 주세요.';
  if (Notification.permission === 'denied') return '이 브라우저에서 알림이 차단됐습니다. 기기의 사이트 알림 권한을 확인해 주세요.';
  if (!loaded) return '알림 서버를 확인하는 중입니다.';
  if (!config?.publicKey) return enabled ? '알림 서버 연결을 확인할 수 없습니다.' : '푸시 서버 연결 전입니다.';
  if (!registration?.active) return '앱 설치를 확인하는 중입니다. 화면을 다시 열어 주세요.';
  if (!config.configured.length) return '실시간 지수 피드 연결 전입니다. 테스트 알림은 받을 수 있습니다.';
  if (config.configured.length < 2) {
    const label = config.configured.includes('INDEX:KOSPI') ? '코스피' : '코스닥';
    return enabled ? `${label} 알림 수신 중입니다.` : `${label} 시세가 연결됐습니다. 이 기기에서 알림을 켤 수 있습니다.`;
  }
  return enabled ? '코스피·코스닥 알림 수신 중입니다.' : '이 기기에서 코스피·코스닥 알림을 켤 수 있습니다.';
}

function indexAlertControls() {
  const { config, registration, busy, enabled, message } = indexAlertState;
  const available = indexAlertSupported() && Notification.permission !== 'denied' && config?.publicKey && registration?.active;
  return `<p class="note" role="status">${esc(message || indexAlertStatus())}</p>
    <div class="actions">
      <button type="button" data-act="index-alert" data-arg="${enabled ? 'disable' : 'enable'}" ${!available || busy ? 'disabled' : ''}>${enabled ? '이 기기 알림 끄기' : '이 기기 알림 켜기'}</button>
      ${enabled ? `<button type="button" data-act="index-alert" data-arg="test" ${!available || busy ? 'disabled' : ''}>테스트 알림 보내기</button>` : ''}
      ${indexAlertState.loaded && !available && !busy && indexAlertSupported() && window.SH_LIVE_API
        ? '<button type="button" data-act="index-alert" data-arg="reload">연결 다시 확인</button>' : ''}
    </div>`;
}

function indexAlertRedraw() {
  const target = document.getElementById('index-alert-controls');
  if (target) target.innerHTML = indexAlertControls();
}

async function indexAlertLoad() {
  if (indexAlertState.busy || indexAlertState.loaded || !indexAlertSupported()) return;
  indexAlertState.busy = true;
  try {
    indexAlertState.config = await indexAlertRequest();
    indexAlertState.registration = await navigator.serviceWorker.getRegistration();
    if (indexAlertState.registration && !indexAlertState.registration.active) {
      indexAlertState.registration = await navigator.serviceWorker.ready;
    }
    const subscription = await indexAlertState.registration?.pushManager.getSubscription();
    if (subscription && indexAlertState.config.publicKey) {
      indexAlertState.enabled = (await indexAlertRequest('status', subscription)).enabled;
    }
  } catch {
    indexAlertState.config = null;
  } finally {
    indexAlertState.loaded = true;
    indexAlertState.busy = false;
    indexAlertRedraw();
  }
}

function indexAlertPublicKey(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
}

async function indexAlertAction(action) {
  if (action === 'reload') {
    indexAlertState.loaded = false;
    indexAlertState.message = '';
    indexAlertRedraw();
    await indexAlertLoad();
    return;
  }
  const { config, registration } = indexAlertState;
  if (indexAlertState.busy || !config?.publicKey || !registration?.active) return;
  indexAlertState.busy = true;
  indexAlertState.message = '알림 설정을 처리하는 중입니다.';
  indexAlertRedraw();
  try {
    if (action === 'enable' && Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') {
      indexAlertState.message = '알림 허용을 선택하면 이 기기에서 받을 수 있습니다.';
      return;
    }
    let subscription = await registration.pushManager.getSubscription();
    if (action === 'enable') {
      const applicationServerKey = indexAlertPublicKey(config.publicKey);
      const existingKey = new Uint8Array(subscription?.options?.applicationServerKey || []);
      if (subscription && (existingKey.length !== applicationServerKey.length ||
        existingKey.some((byte, i) => byte !== applicationServerKey[i]))) {
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    }
    if (!subscription) {
      indexAlertState.enabled = false;
      indexAlertState.message = '이 기기의 알림을 다시 켜 주세요.';
      return;
    }
    const result = await indexAlertRequest(action, subscription);
    indexAlertState.enabled = result.enabled;
    if (action === 'disable') {
      indexAlertState.message = '이 기기의 알림을 껐습니다.';
      await subscription.unsubscribe().catch(() => {});
    } else {
      indexAlertState.message = action === 'test' ? '테스트 알림을 보냈습니다. 기기의 알림을 확인하세요.' : '';
    }
  } catch (error) {
    indexAlertState.message = error.message === 'test_rate_limit' ? '테스트 알림은 1분 뒤 다시 보낼 수 있습니다.'
      : '알림 설정을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.';
  } finally {
    indexAlertState.busy = false;
    indexAlertRedraw();
  }
}

function viewIndexAlerts() {
  void indexAlertLoad();
  return `<section class="card desk-card" aria-label="지수 알림">
    <div class="card-h"><div class="card-t">지수 알림</div></div>
    <ul class="desk-reasons">
      <li><b>코스피</b><span>100포인트마다</span></li>
      <li><b>코스닥</b><span>50포인트마다 · 660선 추가</span></li>
    </ul>
    <p class="note">장중 기준선을 통과할 때 상회·하회 알림을 보냅니다.</p>
    <div id="index-alert-controls">${indexAlertControls()}</div>
  </section>`;
}

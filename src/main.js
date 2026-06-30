// ===== DOM =====
const permissionScreen = document.getElementById('permission-screen');
const mainScreen       = document.getElementById('main-screen');
const appEl            = document.getElementById('app');
const startBtn         = document.getElementById('start-btn');
const flipBtn          = document.getElementById('flip-btn');
const rotateBtn        = document.getElementById('rotate-btn');
const liveVideo        = document.getElementById('live-video');
const displayCanvas    = document.getElementById('display-canvas');
const videoWrap        = document.getElementById('video-wrap');
const loopBar          = document.getElementById('loop-bar');
const loopProgress     = document.getElementById('loop-progress');
const slowBtn          = document.getElementById('slow-btn');
const loopBtn          = document.getElementById('loop-btn');
const delayBtns        = document.querySelectorAll('.delay-btn');
const chipDelay        = document.getElementById('chip-delay');
const chipSpeed        = document.getElementById('chip-speed');
const chipMode         = document.getElementById('chip-mode');

const ctx = displayCanvas.getContext('2d', { alpha: false });

const captureCanvas = document.createElement('canvas');
const captureCtx    = captureCanvas.getContext('2d', { alpha: false });

// ================================================================
//  앱 상태 — 어떤 상황에서도 초기화하지 않는 값
// ================================================================
let delayMs    = 5000;  // ← 초기화 금지
let slowMo     = false; // ← 초기화 금지
let loopMode   = false;
let facingMode = 'environment';

const CAPTURE_FPS      = 30;
const CAPTURE_INTERVAL = 1000 / CAPTURE_FPS;
const MAX_BUFFER_MS    = 16000;

let frameBuffer   = [];
let loopFrames    = [];
let loopInterval  = null;
let slowStartReal = null;
let slowTime      = null;
let captureTimer  = null;
let displayRaf    = null;
let isReady       = false;
let currentStream = null;

// ================================================================
//  뷰포트 픽셀 잠금 (핵심 변경사항)
//
//  문제의 원인:
//    CSS 의 100%, 100vh, 100vw 는 뷰포트가 바뀌면 자동으로 반응한다.
//    이벤트 리스너를 제거해도, 폰을 기울이면 브라우저가 뷰포트 크기를
//    바꿔서 레이아웃이 흔들린다.
//
//  해결:
//    카메라 시작 시점에 window.innerWidth/Height 를 픽셀 값으로 단 한 번
//    읽어서 snapW, snapH 에 저장한다. 이후로는 이 픽셀 값만 사용한다.
//    position:fixed + 픽셀 크기로 #app 을 고정하면 뷰포트가 변해도
//    CSS 레이아웃이 흔들리지 않는다.
// ================================================================
let snapW      = 0;  // 최초 portrait 기준 짧은 쪽 (세로 모드 너비)
let snapH      = 0;  // 최초 portrait 기준 긴 쪽 (세로 모드 높이)
let snapIsLand = false; // 카메라 시작 당시 기기가 가로였는가

function captureViewport() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  snapIsLand = w > h;
  // snapW = 더 짧은 쪽 (portrait 의 너비), snapH = 더 긴 쪽 (portrait 의 높이)
  snapW = Math.min(w, h);
  snapH = Math.max(w, h);
}

// ================================================================
//  방향 제어 — 오직 버튼 클릭만이 레이아웃을 바꾼다
//  물리 회전 이벤트(resize/orientationchange)는 구독하지 않는다.
//
//  applyLayout() 동작:
//    1. #main-screen 에 .landscape 클래스 토글
//    2. #app 을 position:fixed + 픽셀 크기로 고정
//       desiredLayout ≠ snapIsLand  →  rotate(90deg) 보정
//       desiredLayout = snapIsLand  →  rotation 없음
//    3. 픽셀 기반이므로 뷰포트가 바뀌어도 레이아웃 불변
// ================================================================
let desiredLayout = 'portrait';

function applyLayout() {
  const isLand  = desiredLayout === 'landscape';
  const mismatch = isLand !== snapIsLand;

  mainScreen.classList.toggle('landscape', isLand);

  if (mismatch) {
    // 기기 초기 방향과 원하는 방향이 다름 → CSS rotate 로 보정
    // snapH × snapW (가로) 를 rotate 해서 시각적으로 맞춤
    const deg = isLand ? 90 : -90;
    appEl.style.cssText = [
      'position:fixed',
      `width:${snapH}px`,    // 긴 쪽이 가로 방향
      `height:${snapW}px`,   // 짧은 쪽이 세로 방향
      'top:50%',
      'left:50%',
      `transform:translate(-50%,-50%) rotate(${deg}deg)`,
      'overflow:hidden',
    ].join(';');
  } else {
    // 기기 초기 방향과 원하는 방향 일치 → rotate 불필요
    const w = isLand ? snapH : snapW;
    const h = isLand ? snapW : snapH;
    appEl.style.cssText = [
      'position:fixed',
      `width:${w}px`,
      `height:${h}px`,
      'top:0',
      'left:0',
      'overflow:hidden',
    ].join(';');
  }

  requestAnimationFrame(syncCanvasSize);
}

// ----------------------------------------------------------------
//  회전 버튼 — 레이아웃을 바꾸는 유일한 트리거
// ----------------------------------------------------------------
rotateBtn.addEventListener('click', () => {
  desiredLayout = desiredLayout === 'portrait' ? 'landscape' : 'portrait';
  screen.orientation
    ?.lock?.(desiredLayout === 'landscape' ? 'landscape' : 'portrait')
    .catch(() => {});
  applyLayout();
});

// ================================================================
//  캔버스 크기 동기화
//
//  canvas 픽셀 버퍼(width/height 속성) = videoWrap 실제 크기
//  drawCover() 에서 매 프레임 호출 → ResizeObserver 타이밍 무관
// ================================================================
function syncCanvasSize() {
  const w = videoWrap.clientWidth;
  const h = videoWrap.clientHeight;
  if (w > 0 && h > 0 && (displayCanvas.width !== w || displayCanvas.height !== h)) {
    displayCanvas.width  = w;
    displayCanvas.height = h;
  }
}
new ResizeObserver(syncCanvasSize).observe(videoWrap);

// ================================================================
//  cover-fit 렌더링 (canvas 에는 object-fit 미적용 → JS 에서 계산)
// ================================================================
function drawCover(bitmap) {
  syncCanvasSize(); // ★ 매 프레임 강제 동기화

  const cW = displayCanvas.width;
  const cH = displayCanvas.height;
  if (!cW || !cH || !bitmap?.width || !bitmap?.height) return;

  const scale = Math.max(cW / bitmap.width, cH / bitmap.height);
  ctx.drawImage(
    bitmap,
    (cW - bitmap.width  * scale) / 2,
    (cH - bitmap.height * scale) / 2,
    bitmap.width  * scale,
    bitmap.height * scale,
  );
}

// ================================================================
//  카메라 시작
// ================================================================
startBtn.addEventListener('click', async () => {
  startBtn.disabled    = true;
  startBtn.textContent = '카메라 연결 중...';
  try {
    // 뷰포트 픽셀 잠금 (이 시점 이후 물리 회전 영향 없음)
    captureViewport();

    await startCamera(facingMode);

    permissionScreen.classList.add('hidden');
    mainScreen.classList.remove('hidden');

    // 초기 레이아웃: 기기의 현재 방향과 일치 (rotate 없이)
    desiredLayout = snapIsLand ? 'landscape' : 'portrait';
    applyLayout();

    requestAnimationFrame(() => {
      syncCanvasSize();
      startCapture();
      startDisplay();
    });
  } catch (err) {
    console.error(err);
    startBtn.disabled    = false;
    startBtn.textContent = '카메라 시작';
    alert('카메라 접근에 실패했습니다.\n브라우저 설정에서 카메라 권한을 허용해 주세요.');
  }
});

// ================================================================
//  카메라 전환 — delayMs / slowMo 절대 변경하지 않음
// ================================================================
flipBtn.addEventListener('click', async () => {
  if (flipBtn.classList.contains('switching')) return;
  flipBtn.classList.add('switching');
  const next = facingMode === 'environment' ? 'user' : 'environment';
  try { await switchCamera(next); facingMode = next; }
  catch (e) { console.error('카메라 전환 실패:', e); }
  flipBtn.classList.remove('switching');
});

async function startCamera(facing) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  liveVideo.srcObject = stream;
  await new Promise(r => liveVideo.addEventListener('loadedmetadata', r, { once: true }));
  await liveVideo.play();
  captureCanvas.width  = liveVideo.videoWidth  || 1280;
  captureCanvas.height = liveVideo.videoHeight || 720;
  currentStream = stream;
}

async function switchCamera(facing) {
  stopCapture(); resetBuffer(); stopLoop();
  // loopMode 와 slow 추적 변수만 초기화 — delayMs/slowMo 는 유지
  loopMode = false; loopBtn.classList.remove('active');
  slowStartReal = null; slowTime = null;
  currentStream?.getTracks().forEach(t => t.stop());
  currentStream = null;
  await startCamera(facing);
  isReady = false;
  syncCanvasSize();
  startCapture();
}

// ================================================================
//  프레임 캡처
// ================================================================
function startCapture() {
  if (captureTimer) return;
  captureTimer = setInterval(captureFrame, CAPTURE_INTERVAL);
}
function stopCapture() {
  if (captureTimer) { clearInterval(captureTimer); captureTimer = null; }
}

async function captureFrame() {
  if (liveVideo.readyState < 2) return;
  const now = performance.now();
  captureCtx.drawImage(liveVideo, 0, 0, captureCanvas.width, captureCanvas.height);
  let bitmap;
  try { bitmap = await createImageBitmap(captureCanvas); } catch { return; }
  frameBuffer.push({ time: now, bitmap });
  const cutoff = now - MAX_BUFFER_MS;
  while (frameBuffer.length && frameBuffer[0].time < cutoff) {
    frameBuffer[0].bitmap.close(); frameBuffer.shift();
  }
  if (!isReady && now - (frameBuffer[0]?.time ?? now) >= delayMs) isReady = true;
}

function resetBuffer() {
  frameBuffer.forEach(f => f.bitmap.close());
  frameBuffer = []; isReady = false;
}

// ================================================================
//  디스플레이 루프
// ================================================================
function startDisplay() {
  const loop = () => {
    if (!loopMode) drawDelayedFrame();
    displayRaf = requestAnimationFrame(loop);
  };
  displayRaf = requestAnimationFrame(loop);
}

function drawDelayedFrame() {
  const now = performance.now();
  if (!isReady) {
    const pct = Math.min(100, Math.floor(
      ((now - (frameBuffer[0]?.time ?? now)) / delayMs) * 100
    ));
    setChips({ mode: `⏳ ${pct}%`, modeActive: false });
    return;
  }
  let targetTime;
  if (slowMo) {
    if (!slowStartReal) { slowStartReal = now; slowTime = now - delayMs; }
    slowTime = (now - delayMs) - (now - slowStartReal) * 0.5;
    const earliest = frameBuffer[0]?.time ?? now;
    if (slowTime < earliest) slowTime = earliest;
    targetTime = slowTime;
  } else {
    slowStartReal = null; slowTime = null;
    targetTime = now - delayMs;
  }
  const frame = findClosest(targetTime);
  if (frame) { drawCover(frame.bitmap); setChips({ mode: '▶ 재생 중', modeActive: true }); }
}

function findClosest(t) {
  if (!frameBuffer.length) return null;
  let lo = 0, hi = frameBuffer.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    frameBuffer[mid].time <= t ? (lo = mid) : (hi = mid - 1);
  }
  return frameBuffer[lo];
}

// ================================================================
//  상태 칩
// ================================================================
function setChips({ mode, modeActive } = {}) {
  chipDelay.textContent = `⏱ ${delayMs / 1000}초`;
  chipDelay.classList.add('active');
  chipSpeed.textContent = slowMo ? '🐢 0.5배속' : '▶ 1배속';
  chipSpeed.classList.toggle('active', slowMo);
  if (loopMode) {
    chipMode.textContent = '🔁 구간 반복'; chipMode.classList.add('active');
  } else {
    chipMode.textContent = mode ?? '⏳ 버퍼링...';
    chipMode.classList.toggle('active', !!modeActive);
  }
}
setChips({ mode: '⏳ 버퍼링...', modeActive: false });

// ================================================================
//  딜레이 버튼
// ================================================================
delayBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    delayBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    delayMs = parseInt(btn.dataset.delay, 10) * 1000;
    isReady = false; slowStartReal = null;
    stopLoop(); loopMode = false; loopBtn.classList.remove('active');
    setChips({ mode: '⏳ 버퍼링...', modeActive: false });
    // slowMo 는 유지
  });
});

// ================================================================
//  슬로우 모션
// ================================================================
slowBtn.addEventListener('click', () => {
  slowMo = !slowMo; slowStartReal = null;
  slowBtn.classList.toggle('active', slowMo);
  if (loopMode) { stopLoop(); startLoop(); }
  setChips({ mode: '▶ 재생 중', modeActive: isReady });
});

// ================================================================
//  구간 반복
// ================================================================
loopBtn.addEventListener('click', () => {
  loopMode = !loopMode;
  loopBtn.classList.toggle('active', loopMode);
  loopMode ? startLoop() : stopLoop();
  setChips({ mode: '▶ 재생 중', modeActive: isReady });
});

function startLoop() {
  if (!isReady || !frameBuffer.length) {
    loopMode = false; loopBtn.classList.remove('active'); return;
  }
  const end   = performance.now() - delayMs;
  const start = end - 5000;
  loopFrames  = frameBuffer.filter(f => f.time >= start && f.time <= end);
  if (loopFrames.length < 5) {
    loopMode = false; loopBtn.classList.remove('active'); return;
  }
  let pos = 0;
  const step  = slowMo ? 0.5 : 1;
  const total = loopFrames.length;
  loopBar.classList.remove('hidden');
  loopProgress.style.width = '0%';

  loopInterval = setInterval(() => {
    const frame = loopFrames[Math.floor(pos) % total];
    if (frame) drawCover(frame.bitmap);
    pos = (pos + step) % total;
    loopProgress.style.width = `${(Math.floor(pos) / total) * 100}%`;
    setChips({ mode: '🔁 구간 반복', modeActive: true });
  }, CAPTURE_INTERVAL);
}

function stopLoop() {
  clearInterval(loopInterval); loopInterval = null;
  loopFrames = [];
  loopBar.classList.add('hidden'); loopProgress.style.width = '0%';
}

// ================================================================
//  PWA 서비스 워커
// ================================================================
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then(r => console.log('[SW] 등록 완료:', r.scope))
      .catch(e => console.warn('[SW] 등록 실패:', e));
  });
}

import { db } from './firebase-config.js';
import { collection, onSnapshot, query, orderBy, doc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { COUNTDOWN_WORDS, FINAL_SYNC, AFTER_SYNC } from './sync-data.js';

let isSoundPlaying = false;
let isTimeUp = false; // เป็น true เมื่อถึงเวลา เพื่อหยุดเพลงและไม่ให้เริ่มใหม่
let dayBox = document.getElementById("day-box");
let hrBox = document.getElementById("hr-box");
let minBox = document.getElementById("min-box");
let secBox = document.getElementById("sec-box");

// เวลาเป้าหมาย (เดือนเริ่มที่ 0 = มกราคม) ปีใหม่จริงใช้ new Date(2027, 0, 1, 0, 0, 0)
let endDate = new Date(2027, 0, 1, 0, 0, 0);
let endTime = endDate.getTime();

// ปีของฉากจบ (2026 -> 2027) เมื่อเล่นจบทั้งหมดจะขยับไปปีถัดไปอัตโนมัติ (-> 2027 -> 2028) แล้วกลับหน้านับถอยหลัง
let yearFrom = 2026;
let yearTo = 2027;

// ตัวช่วยจากระบบพลุพื้นหลัง (ถูกกำหนดค่าใน initFireworks)
let fwBurst = null;
let fwRestart = null;

// เสียงแจ้งเตือน: เหลือ 1 นาที และ 10 วินาที เท่านั้น
let s1m = document.getElementById("sound-1min");
let s10s = document.getElementById("countdown_10s");
let alert1 = false;
let addZeroes = (num) => (num < 10 ? `0${num}` : num);

const startOverlay = document.getElementById("start-overlay");
const mainWrapper = document.getElementById("main-wrapper");

let userContributions = [];
let currentIndex = 0;
let cardTimer = null;
let nextCardTimer = null;


let playlist = []; 
let currentTrackIndex = 0; 
let currentTrack = null; 
let isMusicPlaying = false;
let ytPlayer = null;
let isYTReady = false;
let progressInterval = null;
let isSeeking = false; 
let currentVolume = 1.0;

const bgMusicPlayer = document.getElementById('bg-music-player');
const currentSongTitleEl = document.getElementById('current-song-title');
const playPauseBtn = document.getElementById('btn-play-pause');
const playlistModal = document.getElementById('playlist-modal');
const seekBar = document.getElementById('seek-bar');
const currentTimeEl = document.getElementById('current-time');
const totalDurationEl = document.getElementById('total-duration');
const volumeBar = document.getElementById('volume-bar'); // ปุ่มปรับความดัง
const voiceAudio = document.getElementById("countdown_10s");   // เสียงพูดนับถอยหลัง 10 -> 1
const voiceNumberEl = document.getElementById("voice-number"); // ตัวเลขใหญ่กลางจอที่ขยับตามเสียงพูด

const finalMusic = document.getElementById("final-music");
const unlockBtn = document.getElementById("sound-unlock");
const FINAL_MUSIC_VOLUME = 0.75; // ความดังเพลงตอนจบ (0.0 - 1.0)

const afterMusic = new Audio("song/ss.mp3");
afterMusic.preload = "auto";
const AFTER_MUSIC_VOLUME = 0.75;
const OVERLAP_SECONDS = 2.5; // เริ่ม ss.mp3 ก่อน final.mp3 จบ 1.5 วินาที
let afterMusicStarted = false;
let overlapTimer = null;
afterMusic.addEventListener("ended", () => endFinale()); // เพลงสุดท้ายจบ = จบทั้งหมด -> กลับหน้านับถอยหลัง

// ---------------------------------------------------------
// ตัวจับเวลาที่ไม่ถูกเบราว์เซอร์หน่วงตอนสลับแท็บ/ย่อหน้าต่าง
// (setTimeout/setInterval ปกติจะช้าลงเป็น 1 วินาที หรือนานสุดถึง 1 นาทีเมื่อแท็บถูกซ่อน)
// ---------------------------------------------------------
const bgTimers = (() => {
  let worker = null;
  const cbs = new Map();
  const natives = new Map();
  let nextId = 1;
  try {
    const src = `
      const t = new Map();
      onmessage = (e) => {
        const { cmd, id, ms } = e.data;
        if (cmd === "timeout") t.set(id, setTimeout(() => { t.delete(id); postMessage(id); }, ms));
        else if (cmd === "interval") t.set(id, setInterval(() => postMessage(id), ms));
        else if (cmd === "clear") { clearTimeout(t.get(id)); clearInterval(t.get(id)); t.delete(id); }
      };`;
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    worker.onmessage = (e) => {
      const c = cbs.get(e.data);
      if (!c) return;
      if (c.once) cbs.delete(e.data);
      c.fn();
    };
  } catch (err) {
    worker = null; // ถ้า Worker ใช้ไม่ได้ ถอยกลับไปใช้ตัวจับเวลาปกติ
  }
  function start(cmd, fn, ms) {
    const id = nextId++;
    if (worker) {
      cbs.set(id, { fn, once: cmd === "timeout" });
      worker.postMessage({ cmd, id, ms });
    } else {
      natives.set(id, cmd === "timeout"
        ? setTimeout(() => { natives.delete(id); fn(); }, ms)
        : setInterval(fn, ms));
    }
    return id;
  }
  function clear(id) {
    if (id == null) return;
    if (worker) { cbs.delete(id); worker.postMessage({ cmd: "clear", id }); }
    else { clearTimeout(natives.get(id)); clearInterval(natives.get(id)); natives.delete(id); }
  }
  return {
    setTimeout: (fn, ms) => start("timeout", fn, ms),
    setInterval: (fn, ms) => start("interval", fn, ms),
    clear
  };
})();

function playAfterMusic() {
  if (afterMusicStarted) return;
  afterMusicStarted = true;
  bgTimers.clear(overlapTimer);
  safePlay(afterMusic, AFTER_MUSIC_VOLUME).then(ok => {
    if (!ok && afterMusic.error) bgTimers.setTimeout(endFinale, 3000); // ไม่มีไฟล์ ss.mp3 ให้จบเลย
  });
}

function playFinalThenAfter() {
  finalMusic.currentTime = 0;
  finalMusic.addEventListener("ended", playAfterMusic); // กันพลาด
  overlapTimer = bgTimers.setInterval(() => {
    const left = finalMusic.duration - finalMusic.currentTime;
    if (!finalMusic.paused && left <= OVERLAP_SECONDS) playAfterMusic();
  }, 50);
  safePlay(finalMusic, FINAL_MUSIC_VOLUME).then(ok => {
    if (!ok && finalMusic.error) playAfterMusic(); // ไม่มีไฟล์ final.mp3 ให้เล่น ss.mp3 เลย
  });
}
const SILENT_WAV = "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==";
const blocked = new Map(); // เสียงที่โดนบล็อก รอผู้ใช้แตะจอ
let audioCtx = null;

function getAudioCtx() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!audioCtx && AudioCtx) audioCtx = new AudioCtx();
  if (audioCtx && audioCtx.state !== "running") audioCtx.resume().catch(() => {});
  return audioCtx;
}

function queueRetry(key, retry) {
  blocked.set(key, retry);
  if (unlockBtn) unlockBtn.hidden = false;
}

function retryBlocked() {
  if (audioCtx && audioCtx.state !== "running") audioCtx.resume().catch(() => {});
  const jobs = [...blocked.values()];
  blocked.clear();
  if (unlockBtn) unlockBtn.hidden = true;
  jobs.forEach(job => job());
}
["click", "touchend", "keydown"].forEach(ev => window.addEventListener(ev, retryBlocked));

function safePlay(audio, volume = 1.0) {
  if (!audio) return Promise.resolve(false);
  audio.dataset.priming = "";
  audio.muted = false;
  audio.volume = volume;
  return audio.play().then(() => true).catch(err => {
    console.warn("Sound error:", err);
    if (err.name === "NotAllowedError") queueRetry(audio, () => safePlay(audio, volume));
    return false;
  });
}

// ต้องเรียกจากการกดปุ่มโดยตรง
function unlockAllAudio() {
  getAudioCtx();
  if (bgMusicPlayer && !bgMusicPlayer.getAttribute("src")) bgMusicPlayer.src = SILENT_WAV;
  [s1m, s10s, voiceAudio, finalMusic, afterMusic, bgMusicPlayer].filter(Boolean).forEach(audio => {
    audio.dataset.priming = "1";
    audio.muted = true;
    audio.play().then(() => {
      if (audio.dataset.priming !== "1") return; // ถูกใช้เล่นจริงไปแล้ว ห้ามหยุด
      audio.pause();
      audio.currentTime = 0;
      audio.muted = false;
      audio.dataset.priming = "";
    }).catch(e => console.log("Unlock sound notice:", e));
  });
}

function getYouTubeVideoId(url) {
  if (!url) return null;
  const regExp = /^.*(?:youtu\.be\/|v\/|u\/\w\/|embed\/|shorts\/|live\/|watch\?v=|&v=|music\.youtube\.com\/watch\?v=)([^#&?]*).*/;
  const match = url.match(regExp);
  return (match && match[1].length === 11) ? match[1] : null;
}

function formatAudioUrl(url) {
  if (!url) return '';
  if (url.includes('drive.google.com')) {
    const match = url.match(/\/d\/([a-zA-Z0-9_-]+)/) || url.match(/id=([a-zA-Z0-9_-]+)/);
    if (match && match[1]) {
      return `https://drive.google.com/uc?export=download&id=${match[1]}`;
    }
  }
  return url.trim();
}

function extractSongNameFromUrl(url) {
  if (!url) return "เพลงไม่มีชื่อ";
  try {
    const cleanUrl = url.split('?')[0].split('#')[0];
    const filename = cleanUrl.substring(cleanUrl.lastIndexOf('/') + 1);
    const decodedName = decodeURIComponent(filename);
    const nameWithoutExt = decodedName.replace(/\.[^/.]+$/, "");
    return nameWithoutExt || "เพลงไม่มีชื่อ";
  } catch (e) {
    return "เพลงไม่มีชื่อ";
  }
}

function formatTime(seconds) {
  if (isNaN(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function initYouTubePlayer() {
  if (ytPlayer || !window.YT || !window.YT.Player) return;

  ytPlayer = new YT.Player('youtube-player', {
    height: '200',
    width: '200',
    playerVars: {
      'autoplay': 0,
      'controls': 0,
      'playsinline': 1,
      'enablejsapi': 1,
      'origin': window.location.origin
    },
    events: {
      'onReady': () => { 
        isYTReady = true; 
        if (ytPlayer && typeof ytPlayer.setVolume === 'function') {
          ytPlayer.setVolume(currentVolume * 100);
        }
      },
      'onStateChange': onYTPlayerStateChange,
      'onError': handleYTError
    }
  });
}

function handleSongEnded() {
  if (isTimeUp || !currentTrack) return;
  playNextTrack();
}

function handleSongFailed(track, reason = "ลิงก์ไม่ใช่ไฟล์เสียง หรือเปิดไม่ได้") {
  if (!track) return;
  track.isUnplayable = true;

  if (currentSongTitleEl) {
    currentSongTitleEl.textContent = `⚠️ เล่นไม่ได้: ${track.title} (${reason})`;
  }
  renderPlaylistUI();

  setTimeout(() => {
    if (currentTrack && currentTrack.id === track.id) {
      playNextTrack();
    }
  }, 2500);
}

function handleYTError(e) {
  console.warn("YouTube Error Code:", e.data);
  const reasons = {
    2: "ลิงก์ YouTube ผิด",
    100: "คลิปถูกลบหรือเป็นส่วนตัว",
    101: "เจ้าของคลิปไม่ให้เล่นนอก YouTube",
    150: "เจ้าของคลิปไม่ให้เล่นนอก YouTube"
  };
  handleSongFailed(currentTrack, reasons[e.data] || `YouTube error ${e.data}`);
}

window.onYouTubeIframeAPIReady = function() { initYouTubePlayer(); };
if (window.YT && window.YT.Player) { initYouTubePlayer(); }

function onYTPlayerStateChange(event) {
  if (event.data === YT.PlayerState.ENDED) {
    handleSongEnded();
  } else if (event.data === YT.PlayerState.PAUSED && document.hidden && isMusicPlaying && !isTimeUp) {
    // เบราว์เซอร์หยุดเพลงเองตอนสลับแท็บ (ผู้ใช้ไม่ได้กดหยุด) ให้เล่นต่อ
    try { ytPlayer.playVideo(); } catch (e) {}
  }
}

function loadWishesFromFirebase() {
  try {
    const wishesRef = collection(db, "wishes");
    const q = query(wishesRef, orderBy("createdAt", "asc"));

    onSnapshot(q, (snapshot) => {
      userContributions = [];
      playlist = [];

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();

        if ((data.message && data.message.trim() !== "") || data.mediaUrl || data.imageUrl) {
          userContributions.push(data);
        }

        if (data.songUrl && data.songUrl.trim() !== "") {
          const autoTitle = data.songTitle && data.songTitle.trim() !== "" 
            ? data.songTitle.trim() 
            : extractSongNameFromUrl(data.songUrl);

          playlist.push({
            id: docSnap.id,
            title: autoTitle,
            url: data.songUrl.trim(),
            sender: data.senderName || "ไม่ระบุชื่อ",
            isUnplayable: false
          });
        }
      });

      renderPlaylistUI();

      if (playlist.length > 0 && !isMusicPlaying && !currentTrack) {
        currentTrackIndex = 0;
        playSong(playlist[0]);
      }
    });
  } catch (err) {
    console.error("Firebase Error:", err);
  }
}

function updateMediaSession(track) {
  if (!("mediaSession" in navigator) || !track) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || `Countdown ${yearTo}`,
      artist: track.sender || "",
      album: `Happy New Year ${yearTo}`
    });
    navigator.mediaSession.playbackState = "playing";
  } catch (e) {}
}

function playSong(track) {
  if (isTimeUp || !track || !track.url) return;
  currentTrack = track;
  updateMediaSession(track);

  const ytId = getYouTubeVideoId(track.url);

  if (currentSongTitleEl) {
    currentSongTitleEl.textContent = `${track.title} (โดย: ${track.sender})`;
  }

  if (ytId) {
    if (bgMusicPlayer) bgMusicPlayer.pause();

    const tryPlayYT = (retryCount = 0) => {
      if (isTimeUp || currentTrack !== track) return;
      if (isYTReady && ytPlayer && typeof ytPlayer.loadVideoById === 'function') {
        ytPlayer.loadVideoById(ytId);
        ytPlayer.setVolume(currentVolume * 100);
        ytPlayer.playVideo();
        isMusicPlaying = true;
        if (playPauseBtn) playPauseBtn.textContent = "หยุด";
        // ถ้าผ่านไป 4 วินาทีแล้วยังไม่เล่น ให้ขึ้นปุ่มเปิดเสียง
        setTimeout(() => {
          if (isTimeUp || !isMusicPlaying || currentTrack !== track) return;
          const state = ytPlayer.getPlayerState();
          if (state === -1 || state === 5) queueRetry("yt", () => { if (!isTimeUp) ytPlayer.playVideo(); });
        }, 4000);
      } else if (retryCount < 10) {
        setTimeout(() => tryPlayYT(retryCount + 1), 300);
      } else {
        handleSongFailed(track);
      }
    };
    if (isTimeUp) return;
    tryPlayYT();
  } else {
    if (ytPlayer && isYTReady && typeof ytPlayer.pauseVideo === 'function') {
      ytPlayer.pauseVideo();
    }

    if (bgMusicPlayer) {
      bgMusicPlayer.dataset.priming = "";
      bgMusicPlayer.muted = false;
      bgMusicPlayer.src = formatAudioUrl(track.url);
      bgMusicPlayer.volume = currentVolume;
      bgMusicPlayer.play().then(() => {
        isMusicPlaying = true;
        if (playPauseBtn) playPauseBtn.textContent = "หยุด";
      }).catch(err => {
        console.warn("ไม่สามารถเล่นไฟล์เสียงได้:", err);
        if (err.name === "NotAllowedError") queueRetry("bg", () => playSong(track));
        else if (err.name !== "AbortError") handleSongFailed(track);
      });
    }
  }

  startProgressLoop();
  renderPlaylistUI();
}

function stopAllMusic() {
  isTimeUp = true;
  isMusicPlaying = false;
  clearInterval(progressInterval);

  if (bgMusicPlayer) {
    bgMusicPlayer.pause();
  }
  if (ytPlayer && isYTReady && typeof ytPlayer.stopVideo === 'function') {
    ytPlayer.stopVideo();
  }
  if (playPauseBtn) playPauseBtn.textContent = "เล่น";
}

function togglePlayPause() {
  if (isTimeUp) return;
  if (!currentTrack && playlist.length > 0) {
    playSong(playlist[0]);
    return;
  }
  if (!currentTrack) return;

  const ytId = getYouTubeVideoId(currentTrack.url);

  if (isMusicPlaying) {
    if (ytId && isYTReady && ytPlayer && typeof ytPlayer.pauseVideo === 'function') {
      ytPlayer.pauseVideo();
    } else if (bgMusicPlayer) {
      bgMusicPlayer.pause();
    }
    isMusicPlaying = false;
    if (playPauseBtn) playPauseBtn.textContent = "เล่น";
  } else {
    if (ytId && isYTReady && ytPlayer && typeof ytPlayer.playVideo === 'function') {
      ytPlayer.playVideo();
    } else if (bgMusicPlayer) {
      bgMusicPlayer.play();
    }
    isMusicPlaying = true;
    if (playPauseBtn) playPauseBtn.textContent = "หยุด";
  }
}

function playNextTrack() {
  if (playlist.length > 0) {
    currentTrackIndex = (currentTrackIndex + 1) % playlist.length;
    playSong(playlist[currentTrackIndex]);
  } else {
    currentTrack = null;
    isMusicPlaying = false;
    if (currentSongTitleEl) currentSongTitleEl.textContent = "ไม่มีเพลงในคิว";
    if (playPauseBtn) playPauseBtn.textContent = "เล่น";
  }
}

function playPreviousTrack() {
  if (playlist.length > 0) {
    currentTrackIndex = (currentTrackIndex - 1 + playlist.length) % playlist.length;
    playSong(playlist[currentTrackIndex]);
  }
}

// ---------------------------------------------------------
// ระบบเลื่อนข้ามเวลาเพลง (Seek Bar Function)
// ---------------------------------------------------------
function performSeek() {
  if (!currentTrack || !seekBar) return;

  const ytId = getYouTubeVideoId(currentTrack.url);
  const targetPercent = parseFloat(seekBar.value);

  if (ytId && isYTReady && ytPlayer && typeof ytPlayer.getDuration === 'function') {
    const duration = ytPlayer.getDuration();
    if (duration > 0) {
      const seekToTime = (targetPercent / 100) * duration;
      ytPlayer.seekTo(seekToTime, true);
    }
  } else if (bgMusicPlayer && bgMusicPlayer.duration) {
    const seekToTime = (targetPercent / 100) * bgMusicPlayer.duration;
    bgMusicPlayer.currentTime = seekToTime;
  }
}

if (seekBar) {
  seekBar.addEventListener('mousedown', () => { isSeeking = true; });
  seekBar.addEventListener('touchstart', () => { isSeeking = true; });

  seekBar.addEventListener('change', () => {
    performSeek();
    isSeeking = false;
  });

  seekBar.addEventListener('input', () => {
    if (!isSeeking) performSeek();
  });
}

// ---------------------------------------------------------
// ระบบปรับความดังของเพลง (Volume Bar Function)
// ---------------------------------------------------------
if (volumeBar) {
  // ตั้งค่าเริ่มต้นของตัวเลื่อนเสียงตามค่าปัจจุบัน
  volumeBar.value = currentVolume;

  volumeBar.addEventListener('input', (e) => {
    currentVolume = parseFloat(e.target.value);

    // ปรับเสียงไฟล์ Audio ปกติ
    if (bgMusicPlayer) {
      bgMusicPlayer.volume = currentVolume;
    }

    // ปรับเสียง YouTube Player (รับค่า 0 - 100)
    if (isYTReady && ytPlayer && typeof ytPlayer.setVolume === 'function') {
      ytPlayer.setVolume(currentVolume * 100);
    }
  });
}

function startProgressLoop() {
  clearInterval(progressInterval);
  progressInterval = setInterval(() => {
    if (!currentTrack || isSeeking) return;

    const ytId = getYouTubeVideoId(currentTrack.url);
    let current = 0, duration = 0;

    if (ytId && isYTReady && ytPlayer && typeof ytPlayer.getCurrentTime === 'function') {
      current = ytPlayer.getCurrentTime() || 0;
      duration = ytPlayer.getDuration() || 0;
    } else if (bgMusicPlayer) {
      current = bgMusicPlayer.currentTime || 0;
      duration = bgMusicPlayer.duration || 0;
    }

    if (duration > 0) {
      if (seekBar) seekBar.value = (current / duration) * 100;
      if (currentTimeEl) currentTimeEl.textContent = formatTime(current);
      if (totalDurationEl) totalDurationEl.textContent = formatTime(duration);
    }
  }, 500);
}

document.getElementById('btn-next')?.addEventListener('click', () => playNextTrack());
document.getElementById('btn-prev')?.addEventListener('click', () => playPreviousTrack());
if (playPauseBtn) playPauseBtn.addEventListener('click', togglePlayPause);
if (bgMusicPlayer) bgMusicPlayer.addEventListener('ended', handleSongEnded);

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
}

function renderPlaylistUI() {
  const container = document.getElementById('playlist-items');
  if (!container) return;
  container.innerHTML = "";

  if (playlist.length === 0) {
    container.innerHTML = '<li style="text-align:center; padding:12px; color:#aaa;">ไม่มีเพลงในคิว</li>';
    return;
  }

  playlist.forEach((track, index) => {
    const li = document.createElement('li');
    const isCurrent = currentTrack && currentTrack.id === track.id;
    li.className = `song-item ${isCurrent ? 'active' : ''} ${track.isUnplayable ? 'unplayable' : ''}`;

    const statusBadge = track.isUnplayable 
      ? `<span style="color: #ff4d4d; font-size: 0.8em; margin-left: 5px;">(เล่นไม่ได้)</span>` 
      : '';

    li.innerHTML = `
      <div class="song-info-text" style="cursor:pointer;">
        <strong>${index + 1}. ${escapeHtml(track.title)} ${statusBadge}</strong>
        <small style="display:block; color:#aaa;">โดย: ${escapeHtml(track.sender)}</small>
      </div>
      <div class="song-actions">
        <button class="btn-delete" data-id="${track.id}">ลบ</button>
      </div>
    `;

    li.querySelector('.song-info-text').addEventListener('click', () => {
      currentTrackIndex = index;
      playSong(track);
    });

    li.querySelector('.btn-delete').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (confirm(`ลบเพลง "${track.title}" ออกจากคิว?`)) {
        await deleteDoc(doc(db, "wishes", track.id));
      }
    });

    container.appendChild(li);
  });
}

document.getElementById('btn-toggle-playlist')?.addEventListener('click', () => playlistModal?.classList.remove('hidden'));
document.getElementById('btn-close-playlist')?.addEventListener('click', () => playlistModal?.classList.add('hidden'));

// =========================================================
// 2. การ์ดแสดงข้อความ/สื่อ
// =========================================================
function displaySequentialContribution() {
  if (isFinale) return;
  let todayDate = new Date();
  let totalSecondsLeft = Math.floor((endTime - todayDate.getTime()) / 1000);
  if (totalSecondsLeft <= 300) return; 

  if (userContributions.length === 0) {
    setTimeout(displaySequentialContribution, 2000);
    return;
  }

  const item = userContributions[currentIndex % userContributions.length];
  const itemNumber = currentIndex + 1;

  const card = document.createElement('div');
  card.className = 'random-card';
  card.classList.add(itemNumber % 2 !== 0 ? 'pos-top-left' : 'pos-top-right');

  if (item.senderName && item.senderName.trim() !== "" && item.senderName !== "ไม่ระบุชื่อ") {
    const sender = document.createElement('div');
    sender.className = 'card-sender';
    sender.textContent = item.senderName;
    card.appendChild(sender);
  }

  const progressBar = document.createElement('div');
  progressBar.className = 'card-progress';

  let displayDuration = 7.5; 
  const mediaUrl = item.mediaUrl || item.imageUrl;
  
  if (mediaUrl && mediaUrl.trim() !== "") {
    if (item.mediaType === 'video') {
      const video = document.createElement('video');
      video.src = mediaUrl;
      video.autoplay = true;
      video.muted = true;
      video.playsInline = true;
      card.appendChild(video);

      video.addEventListener('loadedmetadata', () => {
        if (video.duration && !isNaN(video.duration)) {
          displayDuration = video.duration;
          card.style.animationDuration = `${displayDuration}s`;
          progressBar.style.animationDuration = `${displayDuration}s`;
          scheduleNextCard(card, displayDuration);
        }
      });
    } else {
      const img = document.createElement('img');
      img.src = mediaUrl;
      card.appendChild(img);
    }
  }

  if (item.message && item.message.trim() !== "") {
    const text = document.createElement('p');
    text.className = 'card-text';
    text.textContent = item.message;
    card.appendChild(text);
  }

  card.appendChild(progressBar);
  document.body.appendChild(card);

  card.style.animationDuration = `${displayDuration}s`;
  progressBar.style.animationDuration = `${displayDuration}s`;

  currentIndex++;
  if (!mediaUrl || item.mediaType !== 'video') {
    scheduleNextCard(card, displayDuration);
  }
}

function scheduleNextCard(cardElement, durationSec) {
  clearTimeout(cardTimer);
  clearTimeout(nextCardTimer);
  const durationMs = durationSec * 1000;

  cardTimer = setTimeout(() => {
    if (cardElement && cardElement.parentNode) cardElement.remove();
  }, durationMs);

  nextCardTimer = setTimeout(displaySequentialContribution, durationMs + 500);
}

// =========================================================
// 3. เริ่มต้นระบบทั้งหมด
// =========================================================
let started = false;
let countdownTimer = null;
let alertDelay = null;

function startEverything() {
  if (started) return;
  started = true;
  unlockAllAudio();
  preloadVoiceBuffer();

  // โหมดทดสอบ: เปิด index.html?test=70 เพื่อนับถอยหลัง 70 วินาที
  const test = Number(new URLSearchParams(location.search).get("test"));
  if (test > 0) endTime = Date.now() + test * 1000;

  if (startOverlay) {
    startOverlay.style.opacity = "0";
    setTimeout(() => {
      startOverlay.style.display = "none";
      if (mainWrapper) mainWrapper.style.opacity = "1";
    }, 800);
  }

  countdownTimer = bgTimers.setInterval(countdown, 250);
  countdown();
  if (isTimeUp) return;

  loadWishesFromFirebase();
  displaySequentialContribution();
  initFireworks();
}

document.addEventListener("DOMContentLoaded", () => {
  const btn = document.getElementById("start-btn");
  if (btn) btn.addEventListener("click", startEverything);
});

function playRepeatSound(audioElement) {
  if (!audioElement) return;
  let playCount = 0;
  const startPlaying = () => {
    if (isFinale || voiceStarted) return; // เสียงพูดนับถอยหลังเริ่มแล้ว ไม่ต้องเล่นซ้ำ
    safePlay(audioElement).then(ok => { if (ok) playCount++; });
  };

  audioElement.onended = function() {
    if (playCount < 3) alertDelay = bgTimers.setTimeout(startPlaying, 1000);
    else audioElement.onended = null;
  };
  alertDelay = bgTimers.setTimeout(startPlaying, 500);
}

// =========================================================
// เสียงพูดนับถอยหลัง 10 -> 1 + ตัวเลขใหญ่ที่เด้งตรงกับเสียงพูดทีละคำ
// COUNTDOWN_WORDS[k] = เวลาในไฟล์ countdown_10s.wav ที่เสียงเริ่มพูดคำที่ k (k=0 คือ "10", k=9 คือ "1")
// ไฟล์พูด "1" ที่วินาทีที่ 9.25 จึงต้องให้ตรงกับเวลาเหลือ 1 วินาที => เสียงเริ่มที่เหลือ 10.25 วินาที
// =========================================================
const VOICE_R0 = 11;
let voiceStarted = false;
let lastWordIdx = -1;
let voiceRaf = null;
let lastVoiceSeek = 0;

// เล่นเสียงนับถอยหลังผ่าน Web Audio (ถอดรหัสไว้ล่วงหน้า) ไม่พึ่ง <audio> ที่อาจโดนบล็อก/กรอ/เริ่มช้า
// ถ้าโหลดไม่ได้ (เช่นเปิดจากไฟล์ในเครื่อง) จะถอยกลับไปใช้ <audio> แบบเดิมโดยอัตโนมัติ
let voiceBuffer = null;
let voiceSrc = null;
let voiceCtxStart = 0;
async function preloadVoiceBuffer() {
  try {
    const ac = getAudioCtx();
    if (!ac || !voiceAudio) return;
    const res = await fetch(voiceAudio.currentSrc || voiceAudio.src);
    voiceBuffer = await ac.decodeAudioData(await res.arrayBuffer());
  } catch (e) {
    console.warn("โหลดเสียงนับถอยหลังล่วงหน้าไม่ได้ ใช้ <audio> แทน", e);
  }
}

function syncVoice(remainingSec) {
  if (isFinale || !voiceAudio || remainingSec > VOICE_R0) return;
  const want = VOICE_R0 - remainingSec; // ตำแหน่งที่เสียงควรอยู่ ณ ตอนนี้
  if (!voiceStarted) {
    voiceStarted = true;
    document.body.classList.add("voice-mode");
    const ac = audioCtx;
    if (voiceBuffer && ac && ac.state === "running" && want < voiceBuffer.duration - 0.05) {
      voiceSrc = ac.createBufferSource();
      voiceSrc.buffer = voiceBuffer;
      voiceSrc.connect(ac.destination);
      voiceSrc.start(0, Math.max(0, want));
      voiceCtxStart = ac.currentTime - want;
    } else {
      if (want > 0.3) { try { voiceAudio.currentTime = want; } catch (e) {} } // เริ่มจากต้นไฟล์ได้ ไม่ต้องกรอ
      safePlay(voiceAudio, 1.0);
    }
    voiceRaf = requestAnimationFrame(voiceVisualLoop);
  } else if (!voiceAudio.paused && !voiceAudio.ended && !voiceAudio.seeking && voiceAudio.readyState >= 3 &&
             Math.abs(voiceAudio.currentTime - want) > 1.0 && Date.now() - lastVoiceSeek > 2000) {
    // เพี้ยนจากนาฬิกาเกิน 1 วินาทีจริงๆ (แท็บค้าง) ค่อยกรอ และกรอได้ไม่ถี่ — กรอถี่ๆ ทำให้เสียงขาดหายตอนต้น
    lastVoiceSeek = Date.now();
    try { voiceAudio.currentTime = want; } catch (e) {}
  }
}

function voiceVisualLoop() {
  if (isFinale || !voiceStarted) return;
  const clockT = VOICE_R0 - (endTime - Date.now()) / 1000;
  const t = voiceSrc ? audioCtx.currentTime - voiceCtxStart
          : (!voiceAudio.paused && voiceAudio.currentTime > 0) ? voiceAudio.currentTime : clockT;
  let idx = -1;
  for (let k = 0; k < COUNTDOWN_WORDS.length; k++) {
    if (COUNTDOWN_WORDS[k] <= t) idx = k; else break;
  }
  if (idx !== lastWordIdx) {
    lastWordIdx = idx;
    if (idx >= 0) onVoiceWord(idx);
  }
  voiceRaf = requestAnimationFrame(voiceVisualLoop);
}

function onVoiceWord(idx) {
  const n = 10 - idx;
  if (n <= 0 || !voiceNumberEl) return;
  voiceNumberEl.textContent = n;
  voiceNumberEl.dataset.phase = n <= 3 ? "hot" : "warm";
  voiceNumberEl.classList.remove("pop");
  void voiceNumberEl.offsetWidth; // รีสตาร์ทอนิเมชัน
  voiceNumberEl.classList.add("pop");
  if (fwBurst && n <= 10) {
    const w = window.innerWidth, h = window.innerHeight;
    const shots = n <= 3 ? 3 : 1; // 3, 2, 1 ยิงพลุ 3 ลูกต่อคำ
    for (let i = 0; i < shots; i++) fwBurst(w * (0.15 + Math.random() * 0.7), h * (0.12 + Math.random() * 0.38));
  }
}

function countdown() {
  let remainingTime = endTime - Date.now();
  let totalSecondsLeft = Math.ceil(remainingTime / 1000);

  if (remainingTime <= 0) {
    startFinale();
    return;
  }

  // เล่นเสียงแค่ตอนเหลือ 1 นาที และ 10 วินาที
  if (totalSecondsLeft <= 60 && !alert1) { stopAllMusic(); playRepeatSound(s1m); alert1 = true; }
  // เสียงพูดนับถอยหลัง 10 -> 1 : เริ่มที่ 10.25 วินาทีสุดท้าย และคอยปรับให้ตรงกับนาฬิกาเสมอ
  syncVoice(remainingTime / 1000);
  {
    let daysLeft = Math.floor(remainingTime / (24 * 60 * 60 * 1000));
    let hrsLeft = Math.floor((remainingTime % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
    let minsLeft = Math.floor((remainingTime % (60 * 60 * 1000)) / (60 * 1000));
    let secsLeft = Math.floor((remainingTime % (60 * 1000)) / 1000);

    if (dayBox) dayBox.textContent = addZeroes(daysLeft);
    if (hrBox) hrBox.textContent = addZeroes(hrsLeft);
    if (minBox) minBox.textContent = addZeroes(minsLeft);
    if (secBox) secBox.textContent = addZeroes(secsLeft);

    // หน่วยที่หมดแล้ว (นับจากหน่วยใหญ่สุดที่เป็น 0 ต่อเนื่อง) ให้หายไป เหลือแต่หน่วยที่ยังมี
    let stillLeading = true;
    [[dayBox, daysLeft], [hrBox, hrsLeft], [minBox, minsLeft]].forEach(([el, val]) => {
      const box = el && el.closest(".box");
      if (!box) return;
      const gone = stillLeading && val === 0;
      if (!gone) stillLeading = false;
      box.classList.toggle("unit-gone", gone);
    });
  }
}

// =========================================================
// 4. เอฟเฟกต์พลุ
// =========================================================
function initFireworks() {
  window.requestAnimFrame = (function () {
    return window.requestAnimationFrame || window.webkitRequestAnimationFrame || window.mozRequestAnimationFrame ||
      function (callback) { window.setTimeout(callback, 1000 / 60); };
  })();

  var canvas = document.getElementById("canvas");
  if (!canvas) return;

  var ctx = canvas.getContext("2d"), cw = window.innerWidth, ch = window.innerHeight, fireworks = [], particles = [], hue = 120, timerTotal = 80, timerTick = 0;
  canvas.width = cw; canvas.height = ch;

  function random(min, max) { return Math.random() * (max - min) + min; }
  function calculateDistance(p1x, p1y, p2x, p2y) { return Math.sqrt(Math.pow(p1x - p2x, 2) + Math.pow(p1y - p2y, 2)); }

  function Firework(sx, sy, tx, ty) {
    this.x = sx; this.y = sy; this.sx = sx; this.sy = sy; this.tx = tx; this.ty = ty;
    this.distanceToTarget = calculateDistance(sx, sy, tx, ty);
    this.distanceTraveled = 0; this.coordinates = [[sx, sy], [sx, sy], [sx, sy]];
    this.angle = Math.atan2(ty - sy, tx - sx); this.speed = 2; this.acceleration = 1.05; this.brightness = random(50, 70);
  }

  Firework.prototype.update = function (index) {
    this.coordinates.pop(); this.coordinates.unshift([this.x, this.y]);
    this.speed *= this.acceleration;
    var vx = Math.cos(this.angle) * this.speed, vy = Math.sin(this.angle) * this.speed;
    this.distanceTraveled = calculateDistance(this.sx, this.sy, this.x + vx, this.y + vy);
    if (this.distanceTraveled >= this.distanceToTarget) { createParticles(this.tx, this.ty); fireworks.splice(index, 1); }
    else { this.x += vx; this.y += vy; }
  };

  Firework.prototype.draw = function () {
    ctx.beginPath();
    ctx.moveTo(this.coordinates[this.coordinates.length - 1][0], this.coordinates[this.coordinates.length - 1][1]);
    ctx.lineTo(this.x, this.y);
    ctx.strokeStyle = "hsl(" + hue + ", 100%, " + this.brightness + "%)";
    ctx.stroke();
  };

  function Particle(x, y) {
    this.x = x; this.y = y; this.coordinates = [[x, y], [x, y], [x, y], [x, y], [x, y]];
    this.angle = random(0, Math.PI * 2); this.speed = random(1, 10);
    this.friction = 0.95; this.gravity = 1; this.hue = random(hue - 50, hue + 50);
    this.brightness = random(50, 80); this.alpha = 1; this.decay = random(0.015, 0.03);
  }

  Particle.prototype.update = function (index) {
    this.coordinates.pop(); this.coordinates.unshift([this.x, this.y]);
    this.speed *= this.friction;
    this.x += Math.cos(this.angle) * this.speed; this.y += Math.sin(this.angle) * this.speed + this.gravity;
    this.alpha -= this.decay;
    if (this.alpha <= this.decay) particles.splice(index, 1);
  };

  Particle.prototype.draw = function () {
    ctx.beginPath();
    ctx.moveTo(this.coordinates[this.coordinates.length - 1][0], this.coordinates[this.coordinates.length - 1][1]);
    ctx.lineTo(this.x, this.y);
    ctx.strokeStyle = "hsla(" + this.hue + ", 100%, " + this.brightness + "%, " + this.alpha + ")";
    ctx.stroke();
  };

  function createParticles(x, y) {
    var count = 30; while (count--) particles.push(new Particle(x, y));
  }

  function loop() {
    if (isFinale) return;
    requestAnimFrame(loop);
    hue = random(0, 360);
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
    ctx.fillRect(0, 0, cw, ch);
    ctx.globalCompositeOperation = "lighter";
    var i = fireworks.length; while (i--) { fireworks[i].draw(); fireworks[i].update(i); }
    var j = particles.length; while (j--) { particles[j].draw(); particles[j].update(j); }
    if (timerTick >= timerTotal) {
      fireworks.push(new Firework(cw / 2, ch, random(0, cw), random(0, ch / 2)));
      timerTick = 0;
    } else { timerTick++; }
  }

  window.addEventListener("resize", () => {
    cw = window.innerWidth; ch = window.innerHeight;
    canvas.width = cw; canvas.height = ch;
  });

  fwBurst = (x, y) => createParticles(x, y);
  fwRestart = () => { cw = window.innerWidth; ch = window.innerHeight; canvas.width = cw; canvas.height = ch; loop(); };

  loop();
}
// =========================================================
// 5. ฉากปีใหม่: พลุตัวอักษร (จาก test.html) ตัวเลขปีค้างไว้จนเพลงจบ
// =========================================================
let isFinale = false;
let finaleDone = false;
let finalMusicStarted = false;
let animFrameId = null;

const W = 1280, H = 720, CW = 6, CH = 8, COLS = Math.ceil(W / CW), ROWS = 76;
const HORIZON = ROWS * CH + 6;
const MUSIC_START = 2.7; // วินาทีที่เริ่มเพลงฉากจบ
const PALS = [
  ["#78400e", "#cd7823", "#ffbc50", "#ffecbe"],   // ทอง
  ["#6e0808", "#b91414", "#ff2d28", "#ff8c78"],   // แดง
  ["#6e1e3c", "#c8466e", "#ff78a5", "#ffcddc"]    // ชมพู
];
// พลุเปิดฉาก: เวลา, x, y, รัศมี, สี (0 ทอง, 1 แดง, 2 ชมพู), รูปทรง
const SHOW = [
  [0.70,  640, 238, 246, 0, "ball"], [1.35,  360, 274, 162, 1, "ring"], [1.55,  938, 216, 144, 0, "ball"],
  [2.10,  664, 151, 128, 2, "ball"], [2.45,  342, 180, 144, 0, "ball"], [2.60,  885, 302, 170, 0, "ball"],
  [3.20,  640, 274, 280, 0, "ball"], [4.70,  202, 108,  72, 1, "ring"], [4.80, 1078, 108,  72, 1, "ring"],
  [5.70,  202, 115,  76, 0, "ball"], [5.80, 1078, 115,  76, 0, "ball"], [6.20,  255, 324, 162, 0, "ring"],
  [6.40, 1025, 324, 162, 0, "ring"], [7.20,  640, 317, 332, 1, "ring"], [8.20,  640, 317, 357, 0, "ball"],
  [8.45,  220,  94,  76, 2, "ball"], [8.55, 1060,  94,  76, 2, "ball"]
];

const rand = (a, b) => a + Math.random() * (b - a);

function makeBurst(t, x, y, r, col, shape) {
  const n = Math.floor(60 + r * 0.45);
  const sparks = Array.from({ length: n }, (_, i) => {
    const a = i / n * Math.PI * 2 + rand(-0.04, 0.04);
    const s = r * (shape === "ring" ? rand(0.9, 1.02) : rand(0.3, 1));
    return [Math.cos(a) * s, Math.sin(a) * s];
  });
  return { t, x, y, r, col, sparks, boomed: false };
}

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}

// ตัวอักษรข้อความ (ปีเปลี่ยนตาม yearTo)
function buildWords(year) {
  const mask = makeCanvas(W, HORIZON), m = mask.getContext("2d", { willReadFrequently: true });
  m.fillStyle = "#fff";
  m.textAlign = "center";
  m.textBaseline = "alphabetic";
  m.font = "bold 150px Arial, Helvetica, sans-serif";
  for (const [text, cy, width, height] of [["HAPPY", 170, 500, 120], ["NEW YEAR", 310, 720, 120], [String(year), 472, 600, 156]]) {
    const b = m.measureText(text);
    const tw = b.actualBoundingBoxLeft + b.actualBoundingBoxRight;
    const th = b.actualBoundingBoxAscent + b.actualBoundingBoxDescent;
    m.save();
    m.translate(W / 2 - width / 2, cy - height / 2);
    m.scale(width / tw, height / th);
    m.fillText(text, b.actualBoundingBoxLeft, b.actualBoundingBoxAscent);
    m.restore();
  }
  const px = m.getImageData(0, 0, W, HORIZON).data, list = [];
  for (let cy = 0; cy < ROWS; cy++)
    for (let cx = 0; cx < COLS; cx++) {
      let sum = 0;
      for (let y = 0; y < CH; y++)
        for (let x = 0; x < CW; x++) sum += px[((cy * CH + y) * W + cx * CW + x) * 4 + 3];
      if (sum / (CW * CH) > 110) list.push([cx, cy, "@#%08"[Math.floor(Math.random() * 5)]]);
    }
  return list;
}

const cache = new Map();
function glyph(ch, color) {
  const key = ch + color;
  if (!cache.has(key)) {
    const c = makeCanvas(CW, CH), g = c.getContext("2d");
    g.font = "bold 9px 'DejaVu Sans Mono', Menlo, Consolas, monospace";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillStyle = color;
    g.fillText(ch, CW / 2, CH / 2);
    cache.set(key, c);
  }
  return cache.get(key);
}

function strokeChar(vx, vy) {
  const a = (Math.atan2(vy, vx) * 180 / Math.PI + 180) % 180;
  return a < 22 || a > 158 ? "-" : a < 68 ? "\\" : a < 112 ? "|" : "/";
}

const canvas = document.getElementById("finale");
canvas.width = W; canvas.height = H;
canvas.style.objectFit = "contain";
canvas.style.background = "#000";
const ctx = canvas.getContext("2d");
const sky = makeCanvas(W, H), skyCtx = sky.getContext("2d");
const glow = makeCanvas(Math.round(W / 6), H / 6), glowCtx = glow.getContext("2d");

let words = [];
let bursts = [];
let showStart = 0;
let fallStart = null;       // เวลาที่ตัวอักษรเริ่มร่วง (null = ยังค้างอยู่)
let lastBurstAt = 0;
const syncIdx = { final: 0, after: 0 };

const showTime = () => (performance.now() - showStart) / 1000;

// พลุระหว่างเพลง: ยิงตามจังหวะเด่นจาก sync-data.js
function spawnMusicBursts(t) {
  if (t < 9 || fallStart !== null) return;
  let beat = false;
  for (const [key, audio, data] of [["final", finalMusic, FINAL_SYNC], ["after", afterMusic, AFTER_SYNC]]) {
    if (audio.paused || audio.ended) continue;
    const on = data.onsets;
    let i = syncIdx[key];
    while (i < on.length && on[i][0] <= audio.currentTime) {
      if (audio.currentTime - on[i][0] < 0.2 && on[i][1] >= 7) beat = true;
      i++;
    }
    syncIdx[key] = i;
  }
  const gap = t - lastBurstAt;
  if ((beat && gap > 0.55) || gap > 1.6) { // ช่วงที่ไม่มีจังหวะเด่นก็ยังมีพลุต่อเนื่อง
    lastBurstAt = t;
    const side = Math.random() < 0.5;
    bursts.push(makeBurst(t, side ? rand(100, 360) : rand(920, 1180), rand(90, 330), rand(75, 170),
                          Math.floor(rand(0, 3)), Math.random() < 0.35 ? "ring" : "ball"));
  }
}

function frameCells(t) {
  const cells = new Map();
  function put(cx, cy, ch, level, col) {
    cx = Math.floor(cx); cy = Math.floor(cy);
    if (cx < 0 || cx >= COLS || cy < 0 || cy >= ROWS || level <= 0.08) return;
    const key = cy * COLS + cx, old = cells.get(key);
    if (!old || level > old.level) cells.set(key, { cx, cy, ch, level: Math.min(level, 1), col });
  }

  // จรวดพุ่งขึ้น
  for (const [bt, x, y, , col] of SHOW) {
    const u = (t - (bt - 0.7)) / 0.7;
    if (u < 0 || u >= 1) continue;
    for (let k = 0; k < 26; k++) {
      const v = u - k * 0.012;
      if (v < 0) break;
      const py = HORIZON + (y - HORIZON) * (1 - (1 - v) ** 2);
      put((x + Math.sin(v * 9 + bt) * 4) / CW, py / CH, k < 3 ? "@" : "|", 1 - k / 28, col);
    }
  }

  // ประกายพลุและหาง
  for (const b of bursts) {
    const age = t - b.t;
    if (age < 0 || age >= 1.9) continue;
    const fade = (1 - age / 1.9) ** 0.7;
    for (let k = 0; k < 14; k++) {
      const a = age - k * 0.028;
      if (a < 0) break;
      const d = (1 - Math.exp(-3.2 * a)) / 1.15;
      b.sparks.forEach(([vx, vy], i) => {
        if (k > 3 && (i + k + Math.floor(t * 24)) % 7 === 0) return;
        const ch = k === 0 ? "@" : k < 10 ? strokeChar(vx, vy) : ".";
        put((b.x + vx * d) / CW, (b.y + vy * d + 38 * a * a) / CH, ch, fade * (1 - k / 16), b.col);
      });
    }
  }

  // ข้อความ: กระจายจากกลาง ค้างไว้จนเพลงจบ แล้วค่อยร่วงลง
  if (t > 3.45) words.forEach(([cx, cy, ch], i) => {
    if (fallStart === null) {
      const u = Math.min(1, Math.max(0, (t - 3.45 - (i % 37) * 0.008) / 0.7));
      const e = 1 - (1 - u) ** 3;
      const shimmer = 0.86 + 0.14 * Math.sin(t * 7 + cx * 0.35 + cy * 0.2);
      put(Math.round(COLS / 2 + (cx - COLS / 2) * e), Math.round(310 / CH + (cy - 310 / CH) * e),
          ch, shimmer * Math.min(1, u * 2), 0);
    } else {
      const a = Math.max(0, t - fallStart - (i % 23) * 0.012);
      put(cx, cy + (10 + (i * 13) % 31) * a * a, a > 0.15 ? "|" : ch, 1 - a / 1.25, 0);
    }
  });
  return cells;
}

function drawShow(t) {
  const cells = frameCells(t);
  const light = new Array(COLS).fill(0), tint = new Array(COLS).fill(0);
  skyCtx.clearRect(0, 0, W, H);
  for (const { cx, cy, ch, level, col } of cells.values()) {
    skyCtx.globalAlpha = 0.45 + 0.55 * level;
    skyCtx.drawImage(glyph(ch, PALS[col][Math.min(3, Math.floor(level * 4))]), cx * CW, cy * CH);
    light[cx] += level; tint[cx] = col;
  }
  // เงาสะท้อนน้ำ
  for (let row = 0; row < 10; row++)
    for (let cx = 8; cx < COLS - 8; cx++) {
      const wave = Math.sin(cx * 0.55 + row * 2.3 + t * 4) + Math.sin(cx * 0.17 - row + t * 2);
      if (wave < 0.1) continue;
      const src = Math.min(COLS - 1, Math.max(0, Math.floor(cx + Math.sin(t * 3 + row * 1.7 + cx * 0.13) * 4)));
      const power = Math.min(1, light[src] / 12);
      skyCtx.globalAlpha = Math.min(1, (0.55 + 0.65 * power) * (1 - row / 18));
      skyCtx.drawImage(glyph(wave > 1.1 ? "=" : wave > 0.6 ? "-" : ".", light[src] ? PALS[tint[src]][2] : "#96641e"),
                       cx * CW, HORIZON + 6 + row * CH);
    }
  skyCtx.globalAlpha = 1;

  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(sky, 0, 0);
  glowCtx.clearRect(0, 0, glow.width, glow.height);
  glowCtx.drawImage(sky, 0, 0, glow.width, glow.height);
  ctx.globalCompositeOperation = "lighter";
  ctx.drawImage(glow, 0, 0, W, H);
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#3c3018";
  ctx.fillRect(0, HORIZON, W, 2);
}

// เสียงระเบิดพลุ (สังเคราะห์ด้วย Web Audio) เบาลงเมื่อเพลงเล่นอยู่
let noise = null;
function boom(r) {
  const ac = getAudioCtx();
  if (!ac || ac.state !== "running") return;
  if (!noise) {
    noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const level = finalMusicStarted ? 0.3 : 1;
  const now = ac.currentTime;
  const play = (delay, dur, freq, vol) => {
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), v = ac.createGain();
    src.buffer = noise;
    f.type = "lowpass"; f.frequency.value = freq;
    v.gain.setValueAtTime(vol * level, now + delay);
    v.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
    src.connect(f).connect(v).connect(ac.destination);
    src.start(now + delay, Math.random() * 0.5, dur);
  };
  play(0, 1.3, 400, r / 500);
  for (let i = 0; i < r / 10; i++) play(rand(0.25, 1.3), 0.03, 6000, 0.08);
}

function finaleLoop() {
  const t = showTime();
  spawnMusicBursts(t);
  for (const b of bursts) if (!b.boomed && b.t <= t) { b.boomed = true; if (t - b.t < 0.3) boom(b.r); }
  bursts = bursts.filter(b => t - b.t < 1.9);
  drawShow(t);
  if (!finaleDone) animFrameId = requestAnimationFrame(finaleLoop);
}

function startFinale() {
  if (isFinale) return;
  isFinale = true;
  finaleDone = false;
  cancelAnimationFrame(voiceRaf);
  document.body.classList.remove("voice-mode");
  voiceNumberEl?.classList.remove("pop");

  stopAllMusic();
  bgTimers.clear(countdownTimer);
  bgTimers.clear(alertDelay);
  clearTimeout(cardTimer);
  clearTimeout(nextCardTimer);
  [s1m, s10s].filter(Boolean).forEach(a => { a.onended = null; a.pause(); blocked.delete(a); });
  blocked.delete("yt");
  blocked.delete("bg");
  if (unlockBtn) unlockBtn.hidden = blocked.size === 0;
  document.querySelectorAll(".random-card").forEach(card => card.remove());
  document.getElementById("bg-video")?.pause();

  canvas.style.display = "block";
  words = buildWords(yearTo);
  bursts = SHOW.map(s => makeBurst(...s));
  fallStart = null;
  lastBurstAt = 9;
  syncIdx.final = 0; syncIdx.after = 0;
  finalMusicStarted = false;
  showStart = performance.now();
  finaleLoop();

  // ใช้ bgTimers เพื่อให้เพลงเริ่มตรงเวลาแม้แท็บถูกซ่อน
  bgTimers.setTimeout(() => { if (!finalMusicStarted) { finalMusicStarted = true; playFinalThenAfter(); } }, MUSIC_START * 1000);
}

// =========================================================
// เพลงจบ -> ตัวอักษรร่วง -> ค่อยๆ ซีดหาย -> กลับหน้านับถอยหลังปีถัดไป
// =========================================================
function endFinale() {
  if (!isFinale || fallStart !== null) return;
  fallStart = showTime();
  bgTimers.setTimeout(finishFinale, 1600); // รอให้ตัวอักษรร่วงจนหมด
}

function finishFinale() {
  if (!isFinale || finaleDone) return;
  finaleDone = true; // หยุดวาดฉากจบ
  canvas.style.transition = "opacity 1.5s ease";
  canvas.style.opacity = "0";
  bgTimers.setTimeout(resetToNextYear, 1600);
}

function resetToNextYear() {
  if (!isFinale) return;
  bgTimers.clear(overlapTimer);
  cancelAnimationFrame(animFrameId);
  [finalMusic, afterMusic, voiceAudio].forEach(a => { try { a.pause(); a.currentTime = 0; } catch (e) {} });
  canvas.style.display = "none";
  canvas.style.opacity = "";
  canvas.style.transition = "";
  bursts = [];

  // ปีถัดไป: 2026->2027 จบแล้ว => นับถอยหลังไป 1 ม.ค. 2028
  yearFrom = yearTo;
  yearTo += 1;
  endTime = new Date(yearTo, 0, 1, 0, 0, 0).getTime();

  isFinale = false; finaleDone = false; isTimeUp = false;
  afterMusicStarted = false; finalMusicStarted = false;
  alert1 = false; isSoundPlaying = false;
  voiceStarted = false; lastWordIdx = -1;
  try { voiceSrc && voiceSrc.stop(); } catch (e) {}
  voiceSrc = null;
  [s1m, s10s].filter(Boolean).forEach(a => { a.onended = null; a.pause(); a.currentTime = 0; });
  blocked.clear();
  if (unlockBtn) unlockBtn.hidden = true;

  const heading = document.getElementById("year-heading");
  if (heading) heading.textContent = `${yearTo} is coming in . . .`;
  document.title = `HAPPY NEW YEAR ${yearTo}`;

  document.getElementById("bg-video")?.play().catch(() => {});
  countdownTimer = bgTimers.setInterval(countdown, 250);
  countdown();
  if (fwRestart) fwRestart();

  // เปิดคิวเพลงและการ์ดคำอวยพรต่อ
  currentTrack = null; isMusicPlaying = false; currentTrackIndex = 0;
  if (playlist.length > 0) playSong(playlist[0]); else renderPlaylistUI();
  displaySequentialContribution();
}

// =========================================================
// 6. สลับหน้าจอ/แท็บแล้วเสียงต้องไม่หาย
// =========================================================
function resumeAudioAfterSwitch() {
  getAudioCtx(); // ปลุก AudioContext ที่ถูกพักไว้
  if (!started) return;

  if (isFinale) {
    if (finalMusicStarted && !afterMusicStarted && finalMusic.paused && !finalMusic.ended && finalMusic.currentTime > 0) {
      safePlay(finalMusic, FINAL_MUSIC_VOLUME);
    }
    if (afterMusicStarted && afterMusic.paused && !afterMusic.ended) {
      safePlay(afterMusic, AFTER_MUSIC_VOLUME);
    }
    return;
  }

  countdown(); // อัปเดตเวลาและเช็กเสียงเตือนทันที

  if (isMusicPlaying && !isTimeUp && currentTrack) {
    if (getYouTubeVideoId(currentTrack.url)) {
      if (isYTReady && ytPlayer && typeof ytPlayer.getPlayerState === "function") {
        const st = ytPlayer.getPlayerState();
        if (st === 2 || st === 5 || st === -1) ytPlayer.playVideo();
      }
    } else if (bgMusicPlayer && bgMusicPlayer.paused && !bgMusicPlayer.ended) {
      bgMusicPlayer.play().catch(() => queueRetry("bg", () => playSong(currentTrack)));
    }
  }
}

document.addEventListener("visibilitychange", () => { if (!document.hidden) resumeAudioAfterSwitch(); });
window.addEventListener("pageshow", resumeAudioAfterSwitch);
window.addEventListener("focus", resumeAudioAfterSwitch);

// เบราว์เซอร์หยุดไฟล์เสียงเองตอนแท็บถูกซ่อน (ไม่ใช่ผู้ใช้กดหยุด) -> เล่นต่อ
if (bgMusicPlayer) {
  bgMusicPlayer.addEventListener("pause", () => {
    if (document.hidden && isMusicPlaying && !isTimeUp && !bgMusicPlayer.ended &&
        currentTrack && !getYouTubeVideoId(currentTrack.url)) {
      bgMusicPlayer.play().catch(() => {});
    }
  });
}

// ปุ่มควบคุมเพลงจากแจ้งเตือน/หน้าจอล็อกบนมือถือ
if ("mediaSession" in navigator) {
  const handlers = {
    play: () => { if (!isMusicPlaying) togglePlayPause(); },
    pause: () => { if (isMusicPlaying) togglePlayPause(); },
    nexttrack: () => playNextTrack(),
    previoustrack: () => playPreviousTrack()
  };
  Object.entries(handlers).forEach(([action, fn]) => {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch (e) {}
  });
}

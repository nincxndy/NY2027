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
let endDate = new Date(2027, 0, 0, 0, 0, 0);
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
afterMusic.addEventListener("ended", () => finishFinale()); // เพลงสุดท้ายจบ = จบทั้งหมด -> กลับหน้านับถอยหลัง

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
    if (!ok && afterMusic.error) bgTimers.setTimeout(finishFinale, 3000); // ไม่มีไฟล์ ss.mp3 ให้จบเลย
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
// 5. ฉากปีใหม่ 2026 -> 2027
// =========================================================
let isFinale = false;
let finaleDone = false;
let finaleResizeHandler = null;

// --- ภาพเคลื่อนไหวตามเสียงเพลงฉากจบ (ใช้ข้อมูลจาก sync-data.js ที่วิเคราะห์จากไฟล์เสียงจริง) ---
let musicPulse = 0;   // 0-1 แรงกระแทกล่าสุดตามจังหวะ/พยางค์เด่น
let musicEnv = 0;     // 0-1 ความดังขณะนี้
let fxBursts = [];    // พลุที่ยิงตามจังหวะเพลง
const syncIdx = { final: 0, after: 0 };

function updateMusicReactive(dt) {
  musicPulse = Math.max(0, musicPulse - dt * 3.2);
  let data = null, key = "", t = 0;
  if (!finalMusic.paused && !finalMusic.ended && finalMusic.currentTime > 0) { data = FINAL_SYNC; key = "final"; t = finalMusic.currentTime; }
  else if (afterMusicStarted && !afterMusic.paused && !afterMusic.ended) { data = AFTER_SYNC; key = "after"; t = afterMusic.currentTime; }
  if (!data) { musicEnv *= 0.9; return; }
  musicEnv = (data.env[Math.min(data.env.length - 1, Math.floor(t * 20))] || 0) / 99;
  const on = data.onsets;
  let i = syncIdx[key];
  if (i > 0 && on[i - 1] && on[i - 1][0] > t + 0.5) i = 0; // เสียงย้อนกลับ
  while (i < on.length && on[i][0] <= t) {
    if (t - on[i][0] < 0.18) spawnMusicBurst(on[i][1]); // ข้ามจังหวะที่เลยมานานแล้ว (กันพลุรัวตอนเฟรมค้าง)
    i++;
  }
  syncIdx[key] = i;
}

function spawnMusicBurst(strength) {
  musicPulse = Math.min(1, Math.max(musicPulse, 0.35 + strength * 0.07));
  if (fxBursts.length > 700) return;
  const big = strength >= 6;
  const cx = width * (0.1 + Math.random() * 0.8);
  const cy = height * (0.1 + Math.random() * 0.5);
  const palette = ['#ffffff', '#ff007f', '#ff66cc', '#f3d163', '#a855f7'];
  const col = palette[(Math.random() * palette.length) | 0];
  const n = big ? 46 : 22;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = (big ? 5 : 3) + Math.random() * (big ? 7 : 4);
    fxBursts.push({
      x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: 1, decay: 0.012 + Math.random() * 0.014,
      size: 1 + Math.random() * 1.8,
      color: Math.random() < 0.7 ? col : '#ffffff'
    });
  }
}

function drawMusicBursts(dt) {
  if (!fxBursts.length) return;
  const k = dt * 60;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = fxBursts.length - 1; i >= 0; i--) {
    const p = fxBursts[i];
    p.x += p.vx * k; p.y += p.vy * k;
    p.vx *= Math.pow(0.95, k);
    p.vy = p.vy * Math.pow(0.95, k) + 0.09 * k;
    p.life -= p.decay * k;
    if (p.life <= 0) { fxBursts.splice(i, 1); continue; }
    ctx.globalAlpha = p.life;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function playTripleShot() {
  const ac = getAudioCtx();
  if (!ac) return;
  const now = ac.currentTime;
  
  // 3 Laser shots in rapid succession
  for(let i = 0; i < 3; i++) {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(700 - i*80, now + i*0.05);
    osc.frequency.exponentialRampToValueAtTime(120, now + 0.35 + i*0.05);
    gain.gain.setValueAtTime(0.18, now + i*0.05);
    gain.gain.linearRampToValueAtTime(0.001, now + 0.35 + i*0.05);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now + i*0.05);
    osc.stop(now + 0.35 + i*0.05);
  }
}
function playCannonExplosion() {
  const ac = getAudioCtx();
  if (!ac) return;
  const now = ac.currentTime;

  // Massive Heavy Sub Bass Impact
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(240, now);
  osc.frequency.exponentialRampToValueAtTime(20, now + 1.8);
  gain.gain.setValueAtTime(0.8, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
  osc.connect(gain);
  gain.connect(ac.destination);
  osc.start(now);
  osc.stop(now + 1.8);

  // Treble Chime
  const chime = ac.createOscillator();
  const chimeGain = ac.createGain();
  chime.type = 'sine';
  chime.frequency.setValueAtTime(600, now);
  chime.frequency.exponentialRampToValueAtTime(1400, now + 0.8);
  chimeGain.gain.setValueAtTime(0.25, now);
  chimeGain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
  chime.connect(chimeGain);
  chimeGain.connect(ac.destination);
  chime.start(now);
  chime.stop(now + 0.8);
}

// --- CANVAS & STATE ---
const canvas = document.getElementById('finale');
const ctx = canvas.getContext('2d');
let width = 0;
let height = 0;

const FONT_FAMILY = "'Inter', system-ui, sans-serif";
let finalMusicStarted = false;
let animFrameId = null;
let stars = [];
let particles = [];
let cannonballs = [];
let progress = 0;
let lastTime = performance.now();
let hasShotSound = false;
let hasExplodedSound = false;

// --- WHITE STARFIELD ---
function createWhiteStarfield() {
  stars = [];
  const numStars = Math.floor((width * height) / 1400);
  for (let i = 0; i < numStars; i++) {
    stars.push({
      x: Math.random() * width,
      y: Math.random() * height,
      z: Math.random() * 3 + 0.5,
      radius: Math.random() * 1.4 + 0.3,
      alpha: Math.random(),
      twinkleSpeed: 0.008 + Math.random() * 0.025
    });
  }
}

function drawWhiteStarfield() {
  const bgGlow = ctx.createRadialGradient(width/2, height/2, 10, width/2, height/2, Math.max(width, height)*0.85);
  bgGlow.addColorStop(0, '#120324');
  bgGlow.addColorStop(0.5, '#070112');
  bgGlow.addColorStop(1, '#020005');
  ctx.fillStyle = bgGlow;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  for (let s of stars) {
    s.alpha += s.twinkleSpeed;
    if (s.alpha > 1 || s.alpha < 0.2) s.twinkleSpeed = -s.twinkleSpeed;

    ctx.beginPath();
    ctx.arc(s.x, s.y, s.radius * s.z, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = Math.max(0, Math.min(1, s.alpha));
    ctx.fill();
  }
  ctx.restore();
}

// --- TEXT SAMPLING ---
function sampleTextPoints(text, fontSize) {
  const offCanvas = document.createElement('canvas');
  const offCtx = offCanvas.getContext('2d');
  offCanvas.width = width;
  offCanvas.height = height;

  offCtx.fillStyle = '#fff';
  offCtx.font = `900 ${fontSize}px ${FONT_FAMILY}`;
  offCtx.textAlign = 'center';
  offCtx.textBaseline = 'middle';
  offCtx.fillText(text, width / 2, height / 2 - 20);

  const imageData = offCtx.getImageData(0, 0, width, height).data;
  const points = [];
  const step = Math.max(3, Math.floor(width / 400));

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (imageData[(y * width + x) * 4 + 3] > 128) {
        points.push({ x, y });
      }
    }
  }
  return points;
}

let target2026 = [];
let target2027 = [];

function buildTextTargets() {
  const mainFontSize = Math.min(width * 0.22, 190);
  target2026 = sampleTextPoints(String(yearFrom), mainFontSize);
  target2027 = sampleTextPoints(String(yearTo), mainFontSize);
}

// --- DRAW HIGH-TECH CANNONS ---
function drawCyberCannons() {
  const cannonPositions = [
    { x: width * 0.15, y: height + 10, angle: -Math.PI / 3.5 }, // Left Cannon
    { x: width * 0.5,  y: height + 10, angle: -Math.PI / 2 },   // Center Cannon
    { x: width * 0.85, y: height + 10, angle: -Math.PI / 1.4 }  // Right Cannon
  ];

  for (let pos of cannonPositions) {
    ctx.save();
    ctx.translate(pos.x, pos.y);

    // Glow
    ctx.shadowBlur = 20;
    ctx.shadowColor = '#ff007f';

    // Cannon Barrel
    ctx.save();
    ctx.rotate(pos.angle + Math.PI / 2);
    const barrelGradient = ctx.createLinearGradient(-12, 0, 12, 0);
    barrelGradient.addColorStop(0, '#a855f7');
    barrelGradient.addColorStop(0.5, '#ffffff');
    barrelGradient.addColorStop(1, '#ff007f');
    ctx.fillStyle = barrelGradient;
    ctx.fillRect(-12, -55, 24, 55);
    
    // Barrel Ring Accent
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-14, -58, 28, 6);
    ctx.restore();

    // Cannon Dome Base
    const baseGrad = ctx.createRadialGradient(0, 0, 5, 0, 0, 45);
    baseGrad.addColorStop(0, '#ffffff');
    baseGrad.addColorStop(0.5, '#a855f7');
    baseGrad.addColorStop(1, '#1e0536');
    ctx.fillStyle = baseGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 45, Math.PI, 0, false);
    ctx.fill();

    ctx.restore();
  }
}

// --- INIT SPECTACLE ---
function initSpectacle(keepProgress = false) {
  if (animFrameId) cancelAnimationFrame(animFrameId);

  if (!keepProgress) {
    progress = 0;
    hasShotSound = false;
    hasExplodedSound = false;
    finalMusicStarted = false;
  }
  particles = [];
  cannonballs = [];
  fxBursts = [];

  const targetX = width / 2;
  const targetY = height / 2 - 20;

  // 3 Cannonballs from Left, Center, Right
  const origins = [
    { x: width * 0.15, y: height - 30 },
    { x: width * 0.5,  y: height - 30 },
    { x: width * 0.85, y: height - 30 }
  ];

  for (let orig of origins) {
    cannonballs.push({
      x: orig.x,
      y: orig.y,
      startX: orig.x,
      startY: orig.y,
      targetX: targetX + (orig.x - width/2)*0.2, // Slightly spread targets
      targetY: targetY,
      radius: 7,
      trail: []
    });
  }

  const count = Math.max(target2026.length, target2027.length, 1200);
  for (let i = 0; i < count; i++) {
    const p26 = target2026[i % target2026.length] || { x: width/2, y: height/2 };
    const p27 = target2027[i % target2027.length] || { x: width/2, y: height/2 };

    const angle = Math.random() * Math.PI * 2;
    const speed = Math.random() * 26 + 12; // Explosive Velocity

    particles.push({
      x: progress >= 1.4 ? p27.x : p26.x,
      y: progress >= 1.4 ? p27.y : p26.y,
      originX: p26.x,
      originY: p26.y,
      targetX: p27.x,
      targetY: p27.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: Math.random() * 2.5 + 1.2,
      color: (() => { const r = Math.random(); return r < 0.4 ? '#ffffff' : r < 0.65 ? '#f3d163' : r < 0.85 ? '#ff66cc' : '#ff007f'; })(),
      delay: (p27.x / Math.max(1, width)) * 0.3, // ประกอบจากซ้ายไปขวา
      phase: Math.random() * Math.PI * 2
    });
  }

  lastTime = performance.now();
  loop();
}

// --- MAIN RENDER LOOP ---
function loop() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  // Fast travel progress (~0.35s to hit target)
  progress += dt * 0.45;

  if (progress > 0.05 && !hasShotSound) {
    playTripleShot();
    hasShotSound = true;
  }

  // INSTANT IMPACT: Hits target at progress 0.28!
  const IMPACT_THRESHOLD = 0.28;
  const isExploded = progress >= IMPACT_THRESHOLD;

  if (isExploded && !hasExplodedSound) {
    playCannonExplosion();
    hasExplodedSound = true;
  }

  if (progress >= 1.2 && !finalMusicStarted) {
    finalMusicStarted = true;
    playFinalThenAfter();
  }

  // Draw Starfield & Cannons
  drawWhiteStarfield();
  if (progress >= 1.2) updateMusicReactive(dt);
  drawMusicBursts(dt);

  // --- CHARGE-UP: วงแสงหดเข้าหาตัวเลขปี -> ระเบิดพร้อมแฟลชและคลื่นกระแทก ---
  const cx0 = width / 2, cy0 = height / 2 - 20;
  const maxR = Math.hypot(width, height) / 2;
  const charge = Math.min(1, progress / IMPACT_THRESHOLD);
  if (!isExploded) {
    ctx.save();
    ctx.lineWidth = 3;
    for (let r = 0; r < 3; r++) {
      const f = (charge * 1.6 + r / 3) % 1;
      ctx.globalAlpha = Math.min(1, charge * 1.5) * f;
      ctx.strokeStyle = r % 2 ? '#f3d163' : '#ff66cc';
      ctx.shadowBlur = 20;
      ctx.shadowColor = '#ff007f';
      ctx.beginPath();
      ctx.arc(cx0, cy0, maxR * (1 - f), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  } else {
    const since = progress - IMPACT_THRESHOLD;
    ctx.save();
    for (let r = 0; r < 3; r++) {
      const sr = since - r * 0.06;
      const al = 1 - sr * 2.2;
      if (sr <= 0 || al <= 0) continue;
      ctx.globalAlpha = al;
      ctx.lineWidth = 8 - r * 2;
      ctx.strokeStyle = r === 0 ? '#ffffff' : (r === 1 ? '#f3d163' : '#ff66cc');
      ctx.shadowBlur = 30;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.beginPath();
      ctx.arc(cx0, cy0, sr * maxR * 3.2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    const flash = 1 - since * 6;
    if (flash > 0) {
      ctx.save();
      ctx.globalAlpha = flash * 0.85;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }

  // --- PARTICLES: ปีเก่าสั่น -> ระเบิดหมุนวน -> ไหลวนเข้าประกอบเป็นปีใหม่จากซ้ายไปขวา ---
  ctx.save();
  const settled = progress >= 1.4;
  const tNow = now / 1000;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];

    if (!isExploded) {
      const jit = charge * 6; // สั่นแรงขึ้นก่อนระเบิด
      p.x = p.originX + (Math.random() - 0.5) * jit;
      p.y = p.originY + (Math.random() - 0.5) * jit;
    } else if (progress < 0.52) {
      const dx = p.x - cx0, dy = p.y - cy0; // กระจายออกพร้อมหมุนวน
      p.x += p.vx - dy * 0.035;
      p.y += p.vy + dx * 0.035;
      p.vx *= 0.86;
      p.vy *= 0.86;
    } else if (progress >= 0.52 + p.delay) {
      const dx = p.targetX - p.x, dy = p.targetY - p.y; // ไหลวนเข้าหาตำแหน่งเป้าหมาย
      p.x += dx * 0.12 - dy * 0.05;
      p.y += dy * 0.12 + dx * 0.05;
    }

    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fillStyle = p.color;
    ctx.shadowBlur = 14;
    ctx.shadowColor = '#ff007f';
    ctx.fill();
  }
  ctx.restore();

  // --- HAPPY NEW YEAR: ตัวอักษรเด้งขึ้นมาทีละตัว ---
  const SUB_START = 0.95;
  if (progress > SUB_START) {
    const text = 'HAPPY NEW YEAR';
    const mainFontSize = Math.min(width * 0.22, 190);
    const subFontSize = Math.min(width * 0.08, 62);

    ctx.save();
    ctx.font = `900 ${subFontSize}px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.shadowBlur = 25;
    ctx.shadowColor = '#a855f7';
    const widths = [...text].map(c => ctx.measureText(c).width);
    let x = width / 2 - widths.reduce((a, b) => a + b, 0) / 2;
    const baseY = height / 2 + mainFontSize * 0.65;
    for (let i = 0; i < text.length; i++) {
      const a = Math.min(1, Math.max(0, (progress - SUB_START - i * 0.025) * 6));
      if (a > 0) {
        const ease = 1 - Math.pow(1 - a, 3);
        ctx.globalAlpha = ease;
        ctx.fillStyle = i % 2 ? '#ff66cc' : '#f3d163';
        ctx.fillText(text[i], x, baseY + (1 - ease) * 50);
      }
      x += widths[i];
    }
    ctx.restore();
  }

  if (!finaleDone) {
    animFrameId = requestAnimationFrame(loop); // วนต่อไปตลอดที่เพลงยังเล่น เพื่อให้ขยับตามเสียง
  }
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
  const render = keepProgress => {
    width = canvas.width = window.innerWidth;
    height = canvas.height = window.innerHeight;
    createWhiteStarfield();
    buildTextTargets();
    initSpectacle(keepProgress);
  };
  const fontReady = document.fonts.load("900 100px Inter").catch(() => {});
  const timeout = new Promise(done => setTimeout(done, 800));
  Promise.race([fontReady, timeout]).then(() => {
    render(false);
    finaleResizeHandler = () => render(true);
    window.addEventListener("resize", finaleResizeHandler);

    // ถ้าแท็บถูกซ่อน requestAnimationFrame จะหยุดทำงาน เสียงฉากจบจึงไม่ดัง
    // ตัวสำรองนี้จะยิงเสียงตามเวลาเดิม (ถ้าอนิเมชันเล่นปกติ ธงจะเป็น true แล้ว จึงไม่ซ้ำ)
    bgTimers.setTimeout(() => { if (!hasShotSound) { hasShotSound = true; playTripleShot(); } }, 120);
    bgTimers.setTimeout(() => { if (!hasExplodedSound) { hasExplodedSound = true; playCannonExplosion(); } }, 650);
    bgTimers.setTimeout(() => { if (!finalMusicStarted) { finalMusicStarted = true; playFinalThenAfter(); } }, 2700);
  });
}

// =========================================================
// เล่นจบทั้งหมด -> ค่อยๆ ซีดหาย -> กลับหน้านับถอยหลัง ตั้งเป้าหมายเป็นปีถัดไป (2028)
// =========================================================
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
  if (finaleResizeHandler) { window.removeEventListener("resize", finaleResizeHandler); finaleResizeHandler = null; }
  [finalMusic, afterMusic, voiceAudio].forEach(a => { try { a.pause(); a.currentTime = 0; } catch (e) {} });
  canvas.style.display = "none";
  canvas.style.opacity = "";
  canvas.style.transition = "";
  fxBursts = []; musicPulse = 0; musicEnv = 0; syncIdx.final = 0; syncIdx.after = 0;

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
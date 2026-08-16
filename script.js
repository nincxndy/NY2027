import { db } from './firebase-config.js';
import { collection, onSnapshot, query, orderBy, doc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

let isSoundPlaying = false;
let dayBox = document.getElementById("day-box");
let hrBox = document.getElementById("hr-box");
let minBox = document.getElementById("min-box");
let secBox = document.getElementById("sec-box");

let endDate = new Date(2027, 0, 1, 0, 0, 0); 
let endTime = endDate.getTime();

let s10m = document.getElementById("sound-10min");
let s5m = document.getElementById("sound-5min");
let s1m = document.getElementById("sound-1min");
let s10s = document.getElementById("countdown_10s");
let alert10 = false, alert5 = false, alert1 = false;
let addZeroes = (num) => (num < 10 ? `0${num}` : num);

const startOverlay = document.getElementById("start-overlay");
const mainWrapper = document.getElementById("main-wrapper");

let userContributions = [];
let currentIndex = 0;
let cardTimer = null;
let nextCardTimer = null;

// =========================================================
// 1. ระบบ Music Player (เล่นต่อไม่ลบ + ข้ามเวลา + แจ้งเตือน + ปรับความดัง)
// =========================================================
let playlist = []; 
let currentTrackIndex = 0; 
let currentTrack = null; 
let isMusicPlaying = false;
let ytPlayer = null;
let isYTReady = false;
let progressInterval = null;
let isSeeking = false; 
let currentVolume = 1.0; // ค่าเริ่มต้นความดัง (1.0 = 100%)

const bgMusicPlayer = document.getElementById('bg-music-player');
const currentSongTitleEl = document.getElementById('current-song-title');
const playPauseBtn = document.getElementById('btn-play-pause');
const playlistModal = document.getElementById('playlist-modal');
const seekBar = document.getElementById('seek-bar');
const currentTimeEl = document.getElementById('current-time');
const totalDurationEl = document.getElementById('total-duration');
const volumeBar = document.getElementById('volume-bar'); // ปุ่มปรับความดัง (ถ้ามีใน HTML)

function getYouTubeVideoId(url) {
  if (!url) return null;
  const regExp = /^.*(?:youtu\.be\/|v\/|u\/\w\/|embed\/|shorts\/|watch\?v=|&v=|music\.youtube\.com\/watch\?v=)([^#&?]*).*/;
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
  playNextTrack();
}

function handleSongFailed(track) {
  if (!track) return;
  track.isUnplayable = true;

  if (currentSongTitleEl) {
    currentSongTitleEl.textContent = `⚠️ เล่นไม่ได้: ${track.title} (โดย: ${track.sender})`;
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
  handleSongFailed(currentTrack);
}

window.onYouTubeIframeAPIReady = function() { initYouTubePlayer(); };
if (window.YT && window.YT.Player) { initYouTubePlayer(); }

function onYTPlayerStateChange(event) {
  if (event.data === YT.PlayerState.ENDED) {
    handleSongEnded();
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

function playSong(track) {
  if (!track || !track.url) return;
  currentTrack = track;

  const ytId = getYouTubeVideoId(track.url);

  if (currentSongTitleEl) {
    currentSongTitleEl.textContent = `${track.title} (โดย: ${track.sender})`;
  }

  if (ytId) {
    if (bgMusicPlayer) bgMusicPlayer.pause();

    const tryPlayYT = (retryCount = 0) => {
      if (isYTReady && ytPlayer && typeof ytPlayer.loadVideoById === 'function') {
        ytPlayer.loadVideoById(ytId);
        ytPlayer.setVolume(currentVolume * 100);
        ytPlayer.playVideo();
        isMusicPlaying = true;
        if (playPauseBtn) playPauseBtn.textContent = "หยุด";
      } else if (retryCount < 10) {
        setTimeout(() => tryPlayYT(retryCount + 1), 300);
      } else {
        handleSongFailed(track);
      }
    };
    tryPlayYT();
  } else {
    if (ytPlayer && isYTReady && typeof ytPlayer.pauseVideo === 'function') {
      ytPlayer.pauseVideo();
    }

    if (bgMusicPlayer) {
      bgMusicPlayer.src = formatAudioUrl(track.url);
      bgMusicPlayer.volume = currentVolume;
      bgMusicPlayer.play().then(() => {
        isMusicPlaying = true;
        if (playPauseBtn) playPauseBtn.textContent = "หยุด";
      }).catch(err => {
        console.warn("ไม่สามารถเล่นไฟล์เสียงได้:", err);
        handleSongFailed(track);
      });
    }
  }

  startProgressLoop();
  renderPlaylistUI();
}

function togglePlayPause() {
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
        <strong>${index + 1}. ${track.title} ${statusBadge}</strong>
        <small style="display:block; color:#aaa;">โดย: ${track.sender}</small>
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
function startEverything() {
  if (startOverlay) {
    startOverlay.style.opacity = "0";
    setTimeout(() => {
      startOverlay.style.display = "none";
      if (mainWrapper) mainWrapper.style.opacity = "1";
    }, 800);
  }

  const soundEffects = [s10m, s5m, s1m, s10s].filter(Boolean);
  soundEffects.forEach(audio => {
    audio.volume = 1.0;
    const playPromise = audio.play();
    if (playPromise !== undefined) {
      playPromise.then(() => {
        audio.pause();
        audio.currentTime = 0;
      }).catch(e => console.log("Unlock sound notice:", e));
    }
  });

  setInterval(countdown, 1000);
  countdown();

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
    audioElement.volume = 1.0;
    audioElement.play().then(() => { playCount++; }).catch(e => console.log("Sound error:", e));
  };

  audioElement.onended = function() {
    if (playCount < 3) setTimeout(startPlaying, 1000);
    else audioElement.onended = null;
  };
  setTimeout(startPlaying, 500);
}

function countdown() {
  let todayDate = new Date();
  let remainingTime = endTime - todayDate.getTime();
  let totalSecondsLeft = Math.floor(remainingTime / 1000);

  if (totalSecondsLeft <= 600 && !alert10) { playRepeatSound(s10m); alert10 = true; }
  if (totalSecondsLeft <= 300 && !alert5) { playRepeatSound(s5m); alert5 = true; }
  if (totalSecondsLeft <= 60 && !alert1) { playRepeatSound(s1m); alert1 = true; }
  if (totalSecondsLeft <= 10 && totalSecondsLeft > 0 && !isSoundPlaying) {
    if (s10s) { s10s.volume = 1.0; s10s.play(); }
    isSoundPlaying = true;
  }

  if (remainingTime <= 0) {
    window.location.href = "test.html";
  } else {
    let daysLeft = Math.floor(remainingTime / (24 * 60 * 60 * 1000));
    let hrsLeft = Math.floor((remainingTime % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
    let minsLeft = Math.floor((remainingTime % (60 * 60 * 1000)) / (60 * 1000));
    let secsLeft = Math.floor((remainingTime % (60 * 1000)) / 1000);

    if (dayBox) dayBox.textContent = addZeroes(daysLeft);
    if (hrBox) hrBox.textContent = addZeroes(hrsLeft);
    if (minBox) minBox.textContent = addZeroes(minsLeft);
    if (secBox) secBox.textContent = addZeroes(secsLeft);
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

  loop();
}

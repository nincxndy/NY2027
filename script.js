import { db, collection, addDoc, onSnapshot, query, orderBy } from './firebase-config.js';
import { doc, deleteDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const msgForm = document.getElementById('msg-form');
const songForm = document.getElementById('song-form');
const cdBtn = document.getElementById('cd-btn');

const CLOUDINARY_CLOUD_NAME = "op4q4mqx"; 
const CLOUDINARY_PRESET = "ml_default"; 
const COUNTDOWN_URL = "https://nincxndy.github.io/NY2027/";

if (cdBtn) {
  cdBtn.addEventListener('click', (e) => {
    e.preventDefault(); 
    window.location.href = COUNTDOWN_URL;
  });
}

// ---------------------------------------------------------
// ระบบสลับแท็บ
// ---------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  const tabMsgBtn = document.getElementById('tab-msg-btn');
  const tabSongBtn = document.getElementById('tab-song-btn');
  const tabViewBtn = document.getElementById('tab-view-btn');
  const tabSongsListBtn = document.getElementById('tab-songs-list-btn');

  const msgTab = document.getElementById('msg-tab');
  const songTab = document.getElementById('song-tab');
  const viewTab = document.getElementById('view-tab');
  const songsListTab = document.getElementById('songs-list-tab');

  function switchTab(activeBtn, activeTab) {
    [tabMsgBtn, tabSongBtn, tabViewBtn, tabSongsListBtn].forEach(btn => {
      if (btn) btn.classList.remove('active');
    });

    [msgTab, songTab, viewTab, songsListTab].forEach(tab => {
      if (tab) {
        tab.classList.remove('active');
        tab.style.display = 'none';
      }
    });

    if (activeBtn) activeBtn.classList.add('active');
    if (activeTab) {
      activeTab.classList.add('active');
      activeTab.style.display = 'block';
    }
  }

  tabMsgBtn?.addEventListener('click', () => switchTab(tabMsgBtn, msgTab));
  tabSongBtn?.addEventListener('click', () => switchTab(tabSongBtn, songTab));
  tabViewBtn?.addEventListener('click', () => switchTab(tabViewBtn, viewTab));
  tabSongsListBtn?.addEventListener('click', () => switchTab(tabSongsListBtn, songsListTab));
});

// Helper Functions
function getYouTubeVideoId(url) {
  if (!url) return null;
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=|music\.youtube\.com\/watch\?v=)([^#\&\?]*).*/;
  const match = url.match(regExp);
  return (match && match[2].length === 11) ? match[2] : null;
}

async function fetchYouTubeTitle(url) {
  const videoId = getYouTubeVideoId(url);
  if (!videoId) return null;
  try {
    const res = await fetch(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`);
    if (res.ok) {
      const data = await res.json();
      return data.title;
    }
  } catch (err) {
    console.error("Error fetching YouTube oEmbed:", err);
  }
  return null;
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

// ---------------------------------------------------------
// 1. ส่งฟอร์มข้อความ/รูปภาพ/วิดีโอ
// ---------------------------------------------------------
if (msgForm) {
  msgForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = msgForm.querySelector('.submit-btn');
    const senderName = document.getElementById('msg-user-name')?.value.trim() || "";
    const message = document.getElementById('user-message')?.value.trim() || "";
    const file = document.getElementById('user-media')?.files[0];

    if (!message && !file) {
      alert("กรุณากรอกข้อความ หรืออัปโหลดรูปภาพ/วิดีโอ");
      return;
    }

    if (submitBtn) { submitBtn.disabled = true; submitBtn.innerText = "กำลังบันทึก..."; }

    let mediaUrl = "";
    let mediaType = "";

    try {
      if (file) {
        if (file.type.startsWith('video/')) mediaType = 'video';
        else if (file.type.startsWith('image/')) mediaType = 'image';

        const formData = new FormData();
        formData.append("file", file);
        formData.append("upload_preset", CLOUDINARY_PRESET);

        const uploadRes = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`, {
          method: "POST",
          body: formData
        });

        const uploadData = await uploadRes.json();
        if (!uploadRes.ok) throw new Error(uploadData.error?.message || "อัปโหลดไม่สำเร็จ");
        mediaUrl = uploadData.secure_url;
      }

      await addDoc(collection(db, "wishes"), {
        senderName: senderName,
        message: message,
        mediaUrl: mediaUrl,
        mediaType: mediaType,
        createdAt: new Date()
      });

      alert("ส่งข้อความเรียบร้อยแล้ว!");
      msgForm.reset();
      window.location.href = COUNTDOWN_URL;

    } catch (error) {
      alert("เกิดข้อผิดพลาด: " + error.message);
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.innerText = "ส่งข้อความ / สื่อ"; }
    }
  });
}


// ---------------------------------------------------------
// 2. ระบบฝากเพลง (คิว ไม่จำกัดจำนวนเพลงต่อคน)
// ---------------------------------------------------------
const YT_API_KEY = "AIzaSyA8KgjQ5I1KWFyUu0KUXy6QXla9GcSbrTc"; // ใส่ YouTube Data API v3 key เพื่อเปิดการค้นหาเพลงจาก YouTube

const clientId = (() => {
  try {
    let id = localStorage.getItem("jb_cid");
    if (!id) { id = Math.random().toString(36).slice(2, 12); localStorage.setItem("jb_cid", id); }
    return id;
  } catch { return "anon" + Math.random().toString(36).slice(2, 8); }
})();

let queueSongs = [];
let searchResults = [];
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

function parseYT(input) {
  input = (input || "").trim();
  if (/^[\w-]{11}$/.test(input)) return input;
  const m = input.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/)|music\.youtube\.com\/watch\?(?:.*&)?v=)([\w-]{11})/);
  return m ? m[1] : null;
}

// oEmbed ตอบ 401 ถ้าคลิปห้ามฝังนอก YouTube -> กันเพลงที่เล่นไม่ได้ตั้งแต่ตอนขอ
async function fetchYouTubeMeta(id) {
  try {
    const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent("https://www.youtube.com/watch?v=" + id)}&format=json`);
    if (!res.ok) return null;
    const d = await res.json();
    return { videoId: id, title: d.title, channel: d.author_name, thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` };
  } catch { return null; }
}

function decodeHtml(s) { const t = document.createElement("textarea"); t.innerHTML = s; return t.value; }

async function searchYouTube(q) {
  if (!YT_API_KEY) throw new Error("ยังไม่ได้ตั้ง YT_API_KEY ใน upload.js (ตอนนี้วางลิงก์ YouTube ได้เท่านั้น)");
  const r = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=8&q=${encodeURIComponent(q)}&key=${YT_API_KEY}`);
  if (!r.ok) throw new Error("ค้นหาไม่สำเร็จ (" + r.status + ")");
  const d = await r.json();
  return (d.items || []).map(i => ({
    videoId: i.id.videoId, title: decodeHtml(i.snippet.title), channel: decodeHtml(i.snippet.channelTitle),
    thumb: i.snippet.thumbnails.medium.url
  }));
}

function updateQuota() {
  const txt = `${queueSongs.length} เพลงในคิว`;
  ["quota-song", "quota-list"].forEach(id => { const el = document.getElementById(id); if (el) el.textContent = txt; });
}

function renderResults() {
  const ul = document.getElementById('song-results');
  if (!ul) return;
  ul.innerHTML = searchResults.map((r, i) => {
    const inQ = r.videoId && queueSongs.some(s => s.videoId === r.videoId);
    return `<li><img src="${esc(r.thumb)}" alt="">
      <div class="info"><b>${esc(r.title)}</b>${esc(r.channel)}</div>
      <button type="button" data-i="${i}" ${inQ ? "disabled" : ""}>${inQ ? "อยู่ในคิว" : "+ เพิ่ม"}</button></li>`;
  }).join("");
}

// เพิ่มเพลงเข้าคิว item = { videoId?, url, title, channel?, thumb?, senderName }
async function addSong(item) {
  if (item.videoId && queueSongs.some(s => s.videoId === item.videoId)) throw new Error("เพลงนี้อยู่ในคิวแล้ว");

  await addDoc(collection(db, "wishes"), {
    senderName: item.senderName || "",
    songTitle: item.title,
    songUrl: item.url,
    videoId: item.videoId || "",
    channel: item.channel || "",
    thumb: item.thumb || "",
    cid: clientId,
    status: "queued",
    createdAt: new Date()
  });

  alert("ส่งเพลงเข้าคิวเรียบร้อยแล้ว!");
  songForm?.reset();
  searchResults = [];
  renderResults();
  document.getElementById('tab-songs-list-btn')?.click();
}

if (songForm) {
  songForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = songForm.querySelector('.submit-btn');
    const senderName = document.getElementById('song-user-name')?.value.trim() || "";
    const typedTitle = "";
    const input = document.getElementById('song-url')?.value.trim() || "";

    if (!input) { alert("กรุณาใส่ลิงก์เพลง"); return; }
    if (submitBtn) { submitBtn.disabled = true; submitBtn.innerText = "กำลังตรวจสอบ..."; }

    try {
      const id = parseYT(input);
      if (id) {
        const meta = await fetchYouTubeMeta(id);
        if (!meta) throw new Error("เพลงนี้ไม่อนุญาตให้เล่นนอก YouTube หรือลิงก์ไม่ถูกต้อง");
        await addSong({ ...meta, url: `https://www.youtube.com/watch?v=${id}`, title: typedTitle || meta.title, senderName });
      } else if (/^https?:\/\//i.test(input)) {
        await addSong({ url: input, title: typedTitle || extractSongNameFromUrl(input), senderName });
      } else {
        if (submitBtn) submitBtn.innerText = "กำลังค้นหา...";
        searchResults = await searchYouTube(input);
        renderResults();
        if (!searchResults.length) alert("ไม่พบเพลง ลองคำค้นอื่น");
      }
    } catch (error) {
      alert("เกิดข้อผิดพลาด: " + error.message);
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.innerText = "🔍 ค้นหา"; }
    }
  });

  document.getElementById('song-results')?.addEventListener('click', async (e) => {
    const i = e.target.dataset?.i;
    if (i === undefined) return;
    const r = searchResults[+i];
    const senderName = document.getElementById('song-user-name')?.value.trim() || "";
    e.target.disabled = true;
    try {
      // ตรวจว่าคลิปฝังเล่นนอก YouTube ได้ (ผลค้นหาจาก Piped ไม่กรองให้)
      if (!(await fetchYouTubeMeta(r.videoId))) throw new Error("เพลงนี้ไม่อนุญาตให้เล่นนอก YouTube เลือกเพลงอื่นนะ");
      await addSong({ ...r, url: `https://www.youtube.com/watch?v=${r.videoId}`, senderName });
    } catch (error) {
      alert("เกิดข้อผิดพลาด: " + error.message);
      e.target.disabled = false;
    }
  });
}

// คนออนไลน์: ส่ง heartbeat ให้หน้าจอหลักนับ
const beat = () => setDoc(doc(db, "presence", clientId), { t: Date.now() }).catch(() => {});
beat();
setInterval(beat, 20000);

function listenToFirebaseData() {
  const wishesList = document.getElementById('wishes-list');
  const songsList = document.getElementById('songs-list');

  const wishesRef = collection(db, "wishes");
  const q = query(wishesRef, orderBy("createdAt", "desc"));

  onSnapshot(q, (snapshot) => {
    if (wishesList) wishesList.innerHTML = "";

    let hasMessages = false;
    const songs = [];

    snapshot.forEach((docSnap) => {
      const item = docSnap.data();
      const docId = docSnap.id;

      const sender = item.senderName ? item.senderName.trim() : "ไม่ระบุชื่อ";
      const message = item.message ? item.message.trim() : "";
      const mediaUrl = item.mediaUrl || item.imageUrl || "";
      const mediaType = item.mediaType || "image";
      const songUrl = item.songUrl ? item.songUrl.trim() : "";
      const songTitle = item.songTitle ? item.songTitle.trim() : extractSongNameFromUrl(songUrl);

      if (message !== "" || mediaUrl !== "") {
        hasMessages = true;
        const card = document.createElement('div');
        card.className = 'wish-item';

        let mediaHtml = "";
        if (mediaUrl) {
          if (mediaType === "video") mediaHtml = `<video src="${esc(mediaUrl)}" controls playsinline></video>`;
          else mediaHtml = `<img src="${esc(mediaUrl)}" alt="ภาพอวยพร">`;
        }

        const senderHtml = sender !== "ไม่ระบุชื่อ" ? `<div class="sender">${esc(sender)}</div>` : "";
        const messageHtml = message ? `<div class="msg">${esc(message)}</div>` : "";

        card.innerHTML = `${senderHtml}${messageHtml}${mediaHtml}`;
        if (wishesList) wishesList.appendChild(card);
      }

      // เพลงที่ยังไม่เล่นจบ (status "done" = เล่นแล้ว ไม่แสดง)
      if (songUrl !== "" && item.status !== "done" && item.status !== "failed") {
        songs.push({ id: docId, title: songTitle, sender, cid: item.cid || "", videoId: item.videoId || "", playing: item.status === "playing" });
      }
    });

    if (wishesList && !hasMessages) {
      wishesList.innerHTML = '<p style="text-align:center; color:#aaa;">ยังไม่มีข้อความอวยพร</p>';
    }

    // query เรียงใหม่->เก่า แต่คิวเพลงต้องเก่า->ใหม่ (ลำดับที่เล่นจริง)
    queueSongs = songs.reverse();
    updateQuota();
    renderResults();

    if (!songsList) return;
    songsList.innerHTML = "";
    if (queueSongs.length === 0) {
      songsList.innerHTML = '<p style="text-align:center; color:#aaa;">ไม่มีเพลงในคิว</p>';
      return;
    }

    queueSongs.forEach((song, idx) => {
      const mine = song.cid === clientId;
      const songCard = document.createElement('div');
      songCard.className = 'song-card';
      songCard.innerHTML = `
        <div class="song-card-info">
          <span class="song-card-title">${song.playing ? "▶" : (idx + 1) + "."} ${esc(song.title)}</span>
          <span class="song-card-sender">โดย: ${esc(song.sender)}${song.playing ? " · กำลังเล่น" : ""}</span>
        </div>
        ${mine ? `<button class="btn-delete-song">ลบ</button>` : ""}
      `;

      songCard.querySelector('.btn-delete-song')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (confirm(`คุณต้องการลบเพลง "${song.title}" ออกจากคิวหรือไม่?`)) {
          try {
            await deleteDoc(doc(db, "wishes", song.id));
          } catch (err) {
            alert("ลบไม่สำเร็จ: " + err.message);
          }
        }
      });

      songsList.appendChild(songCard);
    });
  });
}

listenToFirebaseData();

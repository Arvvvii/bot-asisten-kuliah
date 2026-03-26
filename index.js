const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const db = require('./database');

async function startBot() {
    // 1. Ambil versi terbaru WA biar nggak gampang disconnect
    const { version } = await fetchLatestBaileysVersion();
    
    // 2. Setup folder autentikasi
    const { state, saveCreds } = await useMultiFileAuthState('auth_info');
    
    // 3. Konfigurasi Socket WhatsApp
    const sock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: ['Chrome', 'Windows', '10.0.0'],
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 0,
        keepAliveIntervalMs: 10000,
        generateHighQualityQR: true
    });

    // Simpan perubahan kredensial (agar tidak scan QR terus)
    sock.ev.on('creds.update', saveCreds);

    // 4. Monitoring Update Koneksi
    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            console.clear(); 
            console.log('📸 SCAN QR SEKARANG (Gunakan WhatsApp di HP):');
            qrcode.generate(qr, { small: true });
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode || 500;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
            
            console.log(`⚠️ Terputus (Code: ${statusCode}). Mencoba nyambung lagi dalam 5 detik...`);
            
            if (shouldReconnect) {
                setTimeout(() => startBot(), 5000);
            }
        } else if (connection === 'open') {
            console.log('✅ BERHASIL! Bot Asisten Kuliah Arvi sudah ON.');
        }
    });

    // 5. Logika Pesan Masuk
    sock.ev.on('messages.upsert', async ({ messages }) => {
        const msg = messages[0];
        if (!msg.message || msg.key.fromMe) return;

        const sender = msg.key.remoteJid;
        const body = (msg.message.conversation || msg.message.extendedTextMessage?.text || '');
        const lowerBody = body.toLowerCase().trim();

        // --- COMMAND .jadwal ---
        if (lowerBody === '.jadwal') {
            try {
                const [rows] = await db.query('SELECT * FROM jadwal ORDER BY FIELD(hari, "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"), jam ASC');
                let res = '📅 *JADWAL KULIAH ARVI*\n\n';
                
                if (rows.length === 0) {
                    res += 'Belum ada jadwal yang diinput di database.';
                } else {
                    let currentHari = '';
                    rows.forEach(r => {
                        if (currentHari !== r.hari) {
                            res += `\n*${r.hari.toUpperCase()}*\n`;
                            currentHari = r.hari;
                        }
                        res += `⏰ ${r.jam} - ${r.matkul}\n`;
                    });
                }
                await sock.sendMessage(sender, { text: res });
            } catch (e) { 
                console.error(e);
                await sock.sendMessage(sender, { text: '❌ Error saat mengambil jadwal.' });
            }
        }

        // --- COMMAND .tugas ---
        if (lowerBody === '.tugas') {
            try {
                const [rows] = await db.query('SELECT * FROM tugas ORDER BY deadline ASC');
                let res = '📝 *DAFTAR TUGAS*\n\n';
                
                if (rows.length === 0) {
                    res += 'Hore! Bebas tugas untuk saat ini.';
                } else {
                    rows.forEach(r => {
                        // Format tanggal Indonesia rapi
                        const tgl = new Date(r.deadline);
                        const dlRapi = tgl.toLocaleDateString('id-ID', { 
                            day: '2-digit', month: 'long', year: 'numeric' 
                        });
                        res += `📌 *${r.matkul}*\n🗓 DL: ${dlRapi}\nℹ️ ${r.keterangan}\n\n`;
                    });
                }
                await sock.sendMessage(sender, { text: res });
            } catch (e) { 
                console.error(e);
                await sock.sendMessage(sender, { text: '❌ Error saat mengambil daftar tugas.' });
            }
        }

        // --- COMMAND .addtugas ---
        // Format: .addtugas | Matkul | YYYY-MM-DD | Keterangan
        if (lowerBody.startsWith('.addtugas')) {
            try {
                const parts = body.split('|').map(p => p.trim());
                const matkul = parts[1];
                const deadline = parts[2]; 
                const ket = parts[3];

                if (!matkul || !deadline || !ket) {
                    return await sock.sendMessage(sender, { 
                        text: '❌ *Format Salah!*\n\nContoh:\n`.addtugas | PPL Praktikum | 2026-04-04 | Tugas terbaru`' 
                    });
                }

                await db.query('INSERT INTO tugas (matkul, deadline, keterangan) VALUES (?, ?, ?)', [matkul, deadline, ket]);
                await sock.sendMessage(sender, { text: `✅ *BERHASIL!*\nTugas *${matkul}* sudah Arvi simpan ke database.` });
            } catch (e) {
                console.error(e);
                await sock.sendMessage(sender, { text: '❌ *Gagal Simpan!*\nPastikan format tanggal YYYY-MM-DD.' });
            }
        }

        // --- COMMAND .selesai (Tambahan buat hapus tugas) ---
        if (lowerBody.startsWith('.selesai')) {
            try {
                const parts = body.split('|').map(p => p.trim());
                const matkul = parts[1];

                if (!matkul) return await sock.sendMessage(sender, { text: '❌ Format: `.selesai | Nama Matkul`' });

                await db.query('DELETE FROM tugas WHERE matkul LIKE ?', [`%${matkul}%`]);
                await sock.sendMessage(sender, { text: `🔥 Tugas *${matkul}* berhasil dihapus!` });
            } catch (e) { console.error(e) }
        }
    });
}

// Jalankan bot
startBot();
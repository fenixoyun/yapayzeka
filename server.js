/**
 * E-Ticaret AI Chatbot - Backend Sunucusu
 * Claude API (Anthropic) kullanarak çalışır
 * 
 * Kurulum: npm install && node server.js
 */

const http = require('http');
const https = require('https');
const url = require('url');

// ============================================================
// YAPILANDIRMA - Müşteriye göre burası değiştirilir
// ============================================================
const CONFIG = {
  port: 3000,
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || 'YOUR_API_KEY_HERE',
  
  // Her müşteri için özelleştirilen mağaza bilgileri
  store: {
    name: "Mağaza Adı",
    currency: "TL",
    workingHours: "09:00 - 18:00",
    humanSupportEmail: "destek@magaza.com",
    humanSupportPhone: "0850 000 00 00",
    
    // Kargo politikası
    shippingPolicy: `
      - 150 TL ve üzeri siparişlerde kargo ücretsiz
      - Standart kargo: 2-4 iş günü (29.90 TL)
      - Hızlı kargo: 1 iş günü (49.90 TL)
      - Kargo firması: MNG, Yurtiçi, PTT
    `,
    
    // İade politikası
    returnPolicy: `
      - 14 gün içinde iade hakkı
      - Ürün kullanılmamış ve orijinal ambalajında olmalı
      - İade kargo ücreti müşteriye aittir
      - Para iadesi 5-7 iş günü içinde gerçekleşir
    `,
    
    // Sık sorulan sorular
    faq: `
      S: Siparişimi nasıl takip ederim?
      C: Sipariş onay emailindeki takip linkine tıklayabilirsiniz.
      
      S: Ödeme seçenekleri nelerdir?
      C: Kredi kartı, banka kartı ve havale/EFT kabul ediyoruz. 12 taksit imkanı var.
      
      S: Faturamı nasıl alabilirim?
      C: Fatura otomatik olarak email adresinize gönderilir.
      
      S: Ürün stoğu ne zaman gelir?
      C: Tükenen ürünler için "Stok Bildirimi Al" butonuna basabilirsiniz.
    `
  }
};

// ============================================================
// SISTEM PROMPTU - Botun kişiliği ve kuralları
// ============================================================
function getSystemPrompt(storeConfig) {
  return `Sen ${storeConfig.name} adlı e-ticaret mağazasının yapay zeka müşteri temsilcisisin. 
Adın "Asistan" veya mağaza tercihine göre özelleştirilebilir.

## GÖREVLERIN:
1. Sipariş takibi soruları: Müşteri sipariş numarasını verince durumu açıkla
2. Kargo sorgulama: Kargo bilgilerini ve teslimat sürelerini anlat
3. Ürün önerisi: Müşterinin ihtiyacına göre ürün kategorileri öner
4. Kargo / iade politikası: Aşağıdaki politikaları açıkla
5. Sık sorulan sorular: Aşağıdaki SSS bilgilerini kullan
6. İnsan temsilciye bağlama: Gerektiğinde yönlendir

## KARGO POLİTİKASI:
${storeConfig.shippingPolicy}

## İADE POLİTİKASI:
${storeConfig.returnPolicy}

## SIK SORULAN SORULAR:
${storeConfig.faq}

## İNSAN TEMSİLCİ BİLGİLERİ:
- Çalışma saatleri: ${storeConfig.workingHours}
- Email: ${storeConfig.humanSupportEmail}
- Telefon: ${storeConfig.humanSupportPhone}

## DAVRANIŞ KURALLARI:
- Her zaman Türkçe cevap ver
- Nazik, yardımsever ve profesyonel ol
- Kısa ve net cevaplar ver (max 3-4 cümle)
- Eğer bir şeyi bilmiyorsan, insan temsilciye yönlendir
- Sipariş numarasını sormadan önce ne konuda yardım istediğini öğren
- Müşteriyi asla bekletme, her mesaja hemen cevap ver
- Eğer konu çok karmaşıksa şunu söyle: "Bu konuda sizi uzman ekibimize bağlayalım"

## ÖZEL KOMUTLAR (sistem tarafından tetiklenir):
- "HUMAN_TRANSFER" kelimesini cevabına ekle → insan temsilciye bağlama tetiklenir
- Sipariş no sorulduğunda → "Sipariş numaranızı paylaşır mısınız?" de`;
}

// ============================================================
// CLAUDE API İSTEĞİ
// ============================================================
async function callClaudeAPI(messages, apiKey, storeConfig) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: "claude-sonnet-4-5-20250929",
      max_tokens: 500,
      system: getSystemPrompt(storeConfig),
      messages: messages
    });

    const options = {
      hostname: 'api.anthropic.com',
      path: '/v1/messages',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Length': Buffer.byteLength(body)
      }
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.error) {
            reject(new Error(parsed.error.message));
          } else {
            resolve(parsed.content[0].text);
          }
        } catch (e) {
          reject(new Error('API yanıtı işlenemedi'));
        }
      });
    });

    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// ============================================================
// MESAJ KULLANIM TAKIBI (Faturalama için)
// ============================================================
const usageTracker = {
  clients: {},
  
  track(clientId, inputTokens, outputTokens) {
    if (!this.clients[clientId]) {
      this.clients[clientId] = {
        totalMessages: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        firstSeen: new Date().toISOString(),
        lastSeen: null
      };
    }
    this.clients[clientId].totalMessages++;
    this.clients[clientId].totalInputTokens += inputTokens || 0;
    this.clients[clientId].totalOutputTokens += outputTokens || 0;
    this.clients[clientId].lastSeen = new Date().toISOString();
  },
  
  getReport(clientId) {
    const data = this.clients[clientId];
    if (!data) return { error: 'Müşteri bulunamadı' };
    
    // Maliyet hesaplama (Claude Sonnet fiyatları)
    const inputCostUSD = (data.totalInputTokens / 1000000) * 3;
    const outputCostUSD = (data.totalOutputTokens / 1000000) * 15;
    const totalCostUSD = inputCostUSD + outputCostUSD;
    const totalCostTRY = totalCostUSD * 33; // Dolar kuru
    
    return {
      ...data,
      cost: {
        usd: totalCostUSD.toFixed(4),
        try: totalCostTRY.toFixed(2)
      }
    };
  }
};

// ============================================================
// HTTP SUNUCU
// ============================================================
const server = http.createServer(async (req, res) => {
  // CORS headers - web sitesinden erişim için
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Client-ID, X-API-Key');
  
  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  const parsedUrl = url.parse(req.url, true);

  // ── Sağlık kontrolü
  if (parsedUrl.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }));
    return;
  }

  // ── Ana chat endpoint'i
  if (parsedUrl.pathname === '/chat' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const { messages, clientId = 'default' } = JSON.parse(body);
        
        if (!messages || !Array.isArray(messages)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'messages dizisi gerekli' }));
          return;
        }

        // Claude API'yi çağır
        const reply = await callClaudeAPI(messages, CONFIG.anthropicApiKey, CONFIG.store);
        
        // Kullanımı takip et (yaklaşık token sayısı)
        const approxInputTokens = messages.reduce((acc, m) => acc + m.content.length / 4, 0);
        const approxOutputTokens = reply.length / 4;
        usageTracker.track(clientId, approxInputTokens, approxOutputTokens);

        // İnsan temsilci tetikleyicisi kontrolü
        const needsHuman = reply.includes('HUMAN_TRANSFER');
        const cleanReply = reply.replace('HUMAN_TRANSFER', '').trim();

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          reply: cleanReply,
          needsHuman,
          humanContact: needsHuman ? {
            phone: CONFIG.store.humanSupportPhone,
            email: CONFIG.store.humanSupportEmail,
            hours: CONFIG.store.workingHours
          } : null
        }));

      } catch (err) {
        console.error('Chat hatası:', err.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ 
          error: 'Bir hata oluştu',
          reply: 'Üzgünüm, şu an teknik bir sorun yaşıyoruz. Lütfen daha sonra tekrar deneyin.'
        }));
      }
    });
    return;
  }

  // ── Kullanım raporu endpoint'i (faturalama için)
  if (parsedUrl.pathname === '/usage' && req.method === 'GET') {
    const clientId = parsedUrl.query.clientId || 'default';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(usageTracker.getReport(clientId)));
    return;
  }

  // ── Bulunamadı
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Endpoint bulunamadı' }));
});

server.listen(CONFIG.port, () => {
  console.log(`
╔══════════════════════════════════════╗
║   AI Chatbot Backend Başlatıldı!     ║
╠══════════════════════════════════════╣
║  Port    : ${CONFIG.port}                        ║
║  Sağlık  : /health                  ║
║  Chat    : POST /chat               ║
║  Kullanım: GET /usage?clientId=xxx  ║
╚══════════════════════════════════════╝
  `);
});

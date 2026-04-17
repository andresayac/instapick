require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

// Serve static frontend files from src/
app.use(express.static(path.join(__dirname, 'src')));

// --- Instagram Utilities ---
function shortcodeToMediaId(sc) {
    const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let n = BigInt(0);
    for (const c of sc) {
        const i = a.indexOf(c);
        if (i !== -1) n = n * BigInt(64) + BigInt(i);
    }
    return n.toString();
}

const delay = ms => new Promise(res => setTimeout(res, ms));

// Rewrite Instagram CDN URLs through our local proxy
function proxyUrl(originalUrl) {
    if (!originalUrl) return '';
    return '/proxy/image?url=' + encodeURIComponent(originalUrl);
}

// ─── IMAGE PROXY (Reverse Proxy for Instagram CDN) ──────────────────────────
// El servidor descarga la imagen desde Instagram y la sirve al browser.
// El browser solo ve localhost → nunca hay problema de CORS ni hotlinking.
app.get('/proxy/image', async (req, res) => {
    const imageUrl = req.query.url;
    if (!imageUrl) return res.status(400).send('Missing url param');

    // Whitelist: solo dominios conocidos de Instagram
    const allowed = ['instagram.', 'cdninstagram.com', 'fbcdn.net', 'scontent'];
    if (!allowed.some(d => imageUrl.includes(d))) {
        return res.status(403).send('Domain not allowed');
    }

    try {
        const upstream = await fetch(imageUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Referer': 'https://www.instagram.com/',
                'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
            }
        });

        if (!upstream.ok) return res.status(upstream.status).send('Upstream error');

        const contentType = upstream.headers.get('content-type') || 'image/jpeg';
        res.set('Content-Type', contentType);
        res.set('Cache-Control', 'public, max-age=3600');
        res.set('Access-Control-Allow-Origin', '*');

        const buffer = Buffer.from(await upstream.arrayBuffer());
        res.send(buffer);

    } catch (err) {
        console.error('[Proxy] Error:', err.message);
        res.status(502).send('Proxy fetch failed');
    }
});

// Recursively find xdt_api__v1__media__media_id__comments__connection in any nested object
function findCommentsConnection(obj) {
    if (!obj || typeof obj !== 'object') return null;
    if (obj.xdt_api__v1__media__media_id__comments__connection) {
        return obj.xdt_api__v1__media__media_id__comments__connection;
    }
    for (const val of Object.values(obj)) {
        if (Array.isArray(val)) {
            for (const item of val) {
                const found = findCommentsConnection(item);
                if (found) return found;
            }
        } else if (typeof val === 'object') {
            const found = findCommentsConnection(val);
            if (found) return found;
        }
    }
    return null;
}

// Recursively find like_count in any nested object from an Instagram SSR blob
function findLikeCount(obj) {
    if (!obj || typeof obj !== 'object') return null;
    // Direct hit on known fields
    if (typeof obj.like_count === 'number') return obj.like_count;
    if (obj.edge_media_preview_like?.count) return obj.edge_media_preview_like.count;
    if (obj.edge_liked_by?.count) return obj.edge_liked_by.count;
    for (const val of Object.values(obj)) {
        if (Array.isArray(val)) {
            for (const item of val) {
                const found = findLikeCount(item);
                if (found !== null) return found;
            }
        } else if (typeof val === 'object') {
            const found = findLikeCount(val);
            if (found !== null) return found;
        }
    }
    return null;
}

// ─── EXTRACT ENDPOINT ───────────────────────────────────────────────────────
app.post('/api/extract', async (req, res) => {
    try {
        const { url } = req.body;
        if (!url) return res.status(400).json({ success: false, error: 'URL no proporcionada' });

        const m = url.match(/instagram\.com\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/i);
        const shortcode = m ? m[1] : null;
        if (!shortcode) return res.status(400).json({ success: false, error: 'URL de Instagram inválida' });

        const mediaId = shortcodeToMediaId(shortcode);

        console.log(`[Extract] Starting for media_id: ${mediaId} (shortcode: ${shortcode})`);

        // ── STEP 0: Extract SSR pre-loaded comments + like count from page HTML
        const ssrComments = [];
        let ssrLikes = null;
        try {
            const pageRes = await fetch(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                    'Accept-Language': 'es-CO,es;q=0.9',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                }
            });
            if (pageRes.ok) {
                const html = await pageRes.text();

                // Find all <script type="application/json" data-sjs> blocks
                const scriptRe = /<script\s+type="application\/json"\s+[^>]*data-sjs[^>]*>([\s\S]*?)<\/script>/g;
                let scriptMatch;
                while ((scriptMatch = scriptRe.exec(html)) !== null) {
                    try {
                        const blob = JSON.parse(scriptMatch[1]);
                        // Recursively search for the comments connection in the blob
                        const found = findCommentsConnection(blob);
                        if (found?.edges?.length) {
                            for (const edge of found.edges) {
                                const node = edge.node;
                                if (!node?.text) continue;
                                const rawPic = node.user?.profile_pic_url || '';
                                ssrComments.push({
                                    pk: node.pk || '',
                                    username: node.user?.username || 'usuario_desconocido',
                                    text: node.text,
                                    profile_pic: rawPic ? proxyUrl(rawPic) : '',
                                    child_comment_count: node.child_comment_count || 0
                                });
                            }
                        }
                        // Also try to extract like_count from this blob
                        if (ssrLikes === null) {
                            ssrLikes = findLikeCount(blob);
                        }
                    } catch (_) { /* ignore parse errors */ }
                }

                console.log(`[Extract] Step 0 (SSR HTML): ${ssrComments.length} pre-loaded comments`);
            }
        } catch (e) {
            console.warn('[Extract] Step 0 failed (non-critical):', e.message);
        }

        // Helper: fetch all comments for a given sort_order
        async function fetchAllPages(sortOrder) {
            const results = [];
            let hasMore = true;
            let cursor = null;
            let page = 0;
            const maxPages = 30; // 30 × 50 = 1500 max per pass

            while (hasMore && page < maxPages) {
                const variables = {
                    after: cursor,
                    before: null,
                    first: 50,
                    last: null,
                    media_id: mediaId,
                    sort_order: sortOrder,
                    "__relay_internal__pv__PolarisIsLoggedInrelayprovider": false
                };

                const bodyParams = new URLSearchParams({
                    av: '0', __d: 'www', __user: '0', __a: '1', __req: Math.random().toString(36).slice(2, 5),
                    fb_api_caller_class: 'RelayModern',
                    fb_api_req_friendly_name: 'PolarisPostCommentsPaginationQuery',
                    variables: JSON.stringify(variables),
                    doc_id: '26248690958161038'
                });

                const response = await fetch('https://www.instagram.com/graphql/query', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                        'X-IG-App-ID': '936619743392459',
                        'X-ASBD-ID': '198387',
                        'X-CSRFToken': 'missing',
                        'Origin': 'https://www.instagram.com',
                        'Sec-Fetch-Site': 'same-origin'
                    },
                    body: bodyParams.toString()
                });

                if (!response.ok) {
                    console.warn(`[Extract][${sortOrder}] HTTP ${response.status} on page ${page + 1}`);
                    if (page === 0) throw new Error(`Instagram bloqueó la petición con HTTP ${response.status}`);
                    break;
                }

                const data = await response.json();
                const conn = data?.data?.xdt_api__v1__media__media_id__comments__connection;
                if (!conn) {
                    if (page === 0) throw new Error('Estructura GraphQL rechazada o post privado.');
                    break;
                }

                for (const edge of (conn.edges || [])) {
                    const node = edge.node;
                    if (!node?.text) continue;
                    const rawPic = node.user?.profile_pic_url || '';
                    results.push({
                        pk: node.pk || '',
                        username: node.user?.username || 'usuario_desconocido',
                        text: node.text,
                        profile_pic: rawPic ? proxyUrl(rawPic) : '',
                        child_comment_count: node.child_comment_count || 0
                    });
                }

                const pageInfo = conn.page_info || {};
                hasMore = !!pageInfo.has_next_page;
                cursor = hasMore ? pageInfo.end_cursor : null;
                page++;

                console.log(`[Extract][${sortOrder}] Page ${page}: ${results.length} total so far`);
                if (hasMore) await delay(300 + Math.random() * 200);
            }
            return results;
        }

        // Pass 1: popular (forward) — gets the most liked/visible comments
        const popularComments = await fetchAllPages('popular');
        console.log(`[Extract] Pass 1 (popular): ${popularComments.length} comments`);

        await delay(600);

        // Pass 2: recent (forward from newest) — catches comments not in "popular" ranking
        const recentComments = await fetchAllPages('recent');
        console.log(`[Extract] Pass 2 (recent): ${recentComments.length} comments`);

        // Merge SSR + popular + recent, deduplicate by pk / username::text
        const seen = new Set();
        const allRaw = [...ssrComments, ...popularComments, ...recentComments];
        const topComments = [];
        for (const c of allRaw) {
            const key = c.pk || `${c.username}::${c.text}`;
            if (!seen.has(key)) {
                seen.add(key);
                topComments.push(c);
            }
        }
        console.log(`[Extract] After dedup (top-level): ${topComments.length} unique comments`);

        // ── PASS 3: Fetch replies for each parent comment that has children ────
        async function fetchReplies(parentPk) {
            const replies = [];
            let hasMore = true;
            let cursor = null;
            let page = 0;

            while (hasMore && page < 10) {
                const variables = {
                    after: cursor,
                    before: null,
                    media_id: mediaId,
                    parent_comment_id: parentPk,
                    is_chronological: null,
                    first: 50,
                    last: null,
                    "__relay_internal__pv__PolarisIsLoggedInrelayprovider": false
                };

                const bodyParams = new URLSearchParams({
                    av: '0', __d: 'www', __user: '0', __a: '1',
                    __req: Math.random().toString(36).slice(2, 5),
                    fb_api_caller_class: 'RelayModern',
                    fb_api_req_friendly_name: 'PolarisPostChildCommentsQuery',
                    variables: JSON.stringify(variables),
                    doc_id: '26914912424764761' // PolarisPostChildCommentsQuery docId
                });

                const response = await fetch('https://www.instagram.com/graphql/query', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                        'X-IG-App-ID': '936619743392459',
                        'X-ASBD-ID': '198387',
                        'X-CSRFToken': 'missing',
                        'Origin': 'https://www.instagram.com',
                        'Sec-Fetch-Site': 'same-origin'
                    },
                    body: bodyParams.toString()
                });

                if (!response.ok) break;

                const data = await response.json();
                const conn = data?.data?.xdt_api__v1__media__media_id__comments__parent_comment_id__child_comments__connection;
                if (!conn) break;

                for (const edge of (conn.edges || [])) {
                    const node = edge.node;
                    if (!node?.text || node.pk === parentPk) continue;
                    const rawPic = node.user?.profile_pic_url || '';
                    replies.push({
                        pk: node.pk || '',
                        username: node.user?.username || 'usuario_desconocido',
                        text: node.text,
                        profile_pic: rawPic ? proxyUrl(rawPic) : '',
                        child_comment_count: 0
                    });
                }

                const pageInfo = conn.page_info || {};
                hasMore = !!pageInfo.has_next_page;
                cursor = hasMore ? pageInfo.end_cursor : null;
                page++;
                if (hasMore) await delay(300);
            }
            return replies;
        }

        // Only fetch replies for parents that have them
        const parentsWithReplies = topComments.filter(c => c.child_comment_count > 0);
        console.log(`[Extract] Pass 3: fetching replies for ${parentsWithReplies.length} parent comments`);

        const replyComments = [];
        for (let i = 0; i < parentsWithReplies.length; i++) {
            const parent = parentsWithReplies[i];
            const replies = await fetchReplies(parent.pk);
            replyComments.push(...replies);
            if (i < parentsWithReplies.length - 1) await delay(400 + Math.random() * 200);
        }
        console.log(`[Extract] Pass 3: ${replyComments.length} replies fetched`);

        // Final merge: top-level (already deduped) + any new replies
        const allComments = topComments.map(c => ({ username: c.username, text: c.text, profile_pic: c.profile_pic }));
        for (const c of replyComments) {
            const key = c.pk || `${c.username}::${c.text}`;
            if (!seen.has(key)) {
                seen.add(key);
                allComments.push({ username: c.username, text: c.text, profile_pic: c.profile_pic });
            }
        }
        const comments = allComments;
        console.log(`[Extract] Final total: ${comments.length} comments (${topComments.length} top + ${replyComments.length} replies)`);



        if (comments.length === 0) {
            return res.json({ success: false, error: 'No se extrajeron comentarios de la publicación.' });
        }

        // Fetch rich post metadata from Microlink
        let imageUrl = '';
        let authorName = '';
        let authorPic = '';
        let publishDate = new Date().toLocaleString('es-CO');
        let description = '';
        try {
            const mlRes = await fetch('https://api.microlink.io?url=' + encodeURIComponent(url));
            if (mlRes.ok) {
                const mlData = await mlRes.json();
                const d = mlData?.data || {};

                // Post thumbnail
                const rawImg = d.image?.url || '';
                imageUrl = rawImg ? proxyUrl(rawImg) : '';

                // Author info — Microlink returns  in author field
                authorName = d.author || '';

                // Real publish date
                if (d.date) {
                    publishDate = new Date(d.date).toLocaleDateString('es-CO', {
                        year: 'numeric', month: 'long', day: 'numeric'
                    });
                }

                description = d.description || '';

                // Parse likes from Microlink description: "351 likes, 421 comments..."
                // or "1,234 likes" — try multiple formats
                if (ssrLikes === null && description) {
                    const likesMatch = description.match(/([\d,\.]+)\s+likes?/i);
                    if (likesMatch) {
                        const num = parseInt(likesMatch[1].replace(/[,\.]/g, ''), 10);
                        if (!isNaN(num)) ssrLikes = num;
                    }
                }

                // Also try title: "351 Likes, 421 Comments"
                if (ssrLikes === null && d.title) {
                    const titleMatch = d.title.match(/([\d,\.]+)\s+likes?/i);
                    if (titleMatch) {
                        const num = parseInt(titleMatch[1].replace(/[,\.]/g, ''), 10);
                        if (!isNaN(num)) ssrLikes = num;
                    }
                }

                console.log(`[Extract] Likes from Microlink: ${ssrLikes} (description: "${description.slice(0, 80)}")`);
            }
        } catch (e) { /* ignore */ }

        // Fetch account profile pic via Instagram's own user endpoint
        // Extract username from the URL or from Microlink author
        try {
            // Extract username from URL: instagram.com/<username>/p/<shortcode>
            // or instagram.com/<username>/reel/<shortcode>
            const userMatch = url.match(/instagram\.com\/(?:www\.)?([a-zA-Z0-9_.]+)\/(?:p|reel|tv)\//);
            const igUser = userMatch?.[1];
            if (igUser && !['p', 'reel', 'tv', 'stories', 'www'].includes(igUser)) {
                const picRes = await fetch(`https://www.instagram.com/api/v1/users/web_profile_info/?username=${igUser}`, {
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                        'X-IG-App-ID': '936619743392459',
                        'X-ASBD-ID': '198387'
                    }
                });
                if (picRes.ok) {
                    const picData = await picRes.json();
                    const rawPic = picData?.data?.user?.profile_pic_url_hd || picData?.data?.user?.profile_pic_url || '';
                    if (rawPic) authorPic = proxyUrl(rawPic);
                    if (!authorName) authorName = picData?.data?.user?.full_name || igUser;
                }
            }
        } catch (e) { /* ignore */ }

        console.log(`[Extract] Done! ${comments.length} unique comments total`);

        // Format like count nicely: 351 → "351", 1200 → "1.2K"
        const formatNum = n => {
            if (n === null || n === undefined) return '--';
            if (n >= 1000) return (n / 1000).toFixed(1).replace('.0', '') + 'K';
            return n.toString();
        };

        res.json({
            success: true,
            simulated: false,
            post: {
                imageUrl,
                likes: formatNum(ssrLikes),
                totalComments: comments.length,
                publishDate,
                description,
                author: {
                    name: authorName,
                    pic: authorPic
                }
            },
            comments
        });

    } catch (error) {
        console.error('[Extract] Error:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`[🚀] Node Scraper Server running on http://localhost:${PORT}`);
});

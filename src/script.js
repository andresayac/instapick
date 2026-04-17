document.addEventListener('DOMContentLoaded', () => {
    const loadBtn     = document.getElementById('load-btn');
    const loadInput   = document.getElementById('post-url');
    const drawButton  = document.getElementById('draw-button');
    const commentsList= document.getElementById('comments-list');
    const appGrid     = document.getElementById('app-grid');
    const errorBanner = document.getElementById('error-banner');
    const errorMsg    = document.getElementById('error-message');

    let currentPostData = null;

    // ── Error helpers ──────────────────────────────────────────────────────────
    function showError(msg) {
        errorMsg.textContent = msg;
        errorBanner.style.display = 'flex';
        appGrid.style.display = 'none';
    }
    function hideError() {
        errorBanner.style.display = 'none';
    }

    // Apply initial translations after DOM is ready
    applyTranslations();

    // ── Load post ──────────────────────────────────────────────────────────────
    loadBtn.addEventListener('click', loadPost);
    loadInput.addEventListener('keydown', e => { if (e.key === 'Enter') loadPost(); });

    async function loadPost() {
        const url = loadInput.value.trim();
        if (!url) { showError(t('errEmptyUrl')); return; }
        hideError();

        const loadSpan = loadBtn.querySelector('[data-i18n="loadBtn"]') || loadBtn.querySelector('span');
        loadBtn.querySelector('i').className = 'fa-solid fa-spinner fa-spin';
        if (loadSpan) loadSpan.textContent = t('loadingBtn');
        loadBtn.disabled = true;

        try {
            const response = await fetch('/api/extract', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url })
            });
            const data = await response.json();

            if (!data.success) {
                showError(data.error || t('errConnection'));
                return;
            }

            hideError();
            appGrid.style.display = 'grid';
            currentPostData = data;
            renderPostData(data);

        } catch (err) {
            console.error('Fetch error:', err);
            showError(t('errConnection'));
        } finally {
            loadBtn.querySelector('i').className = 'fa-solid fa-cloud-arrow-down';
            if (loadSpan) loadSpan.textContent = t('loadBtn');
            loadBtn.disabled = false;
        }
    }

    // ── Render post ────────────────────────────────────────────────────────────
    function renderPostData(data) {
        const post   = data.post;
        const author = post.author || {};

        // Author avatar
        const avatarEl = document.getElementById('author-avatar');
        if (author.pic) {
            avatarEl.src = author.pic;
            avatarEl.style.display = 'block';
        } else {
            avatarEl.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(author.name || 'IG')}&background=FF3366&color=fff`;
        }
        document.getElementById('author-name').textContent = author.name || 'Instagram';
        document.getElementById('post-date').textContent   = post.publishDate;
        document.getElementById('post-ig-link').href       = loadInput.value.trim() || '#';

        // Post image
        const imgEl      = document.getElementById('post-image');
        const placeholder= document.getElementById('post-image-placeholder');
        if (post.imageUrl) {
            imgEl.src = post.imageUrl;
            imgEl.style.display = 'block';
            placeholder.style.display = 'none';
        } else {
            imgEl.style.display = 'none';
            placeholder.style.display = 'flex';
        }

        document.getElementById('likes-count').textContent    = post.likes;
        document.getElementById('comments-count').textContent = post.totalComments;
        document.getElementById('participants-count').textContent = data.comments.length;

        // Render comment list
        commentsList.innerHTML = '';
        data.comments.forEach((comment, index) => {
            const commentEl = document.createElement('div');
            commentEl.className = 'comment-item';
            commentEl.dataset.index = index;

            const avatarUrl = comment.profile_pic
                ? comment.profile_pic
                : `https://ui-avatars.com/api/?name=${encodeURIComponent(comment.username)}&background=random&color=fff`;

            commentEl.innerHTML = `
                <img src="${avatarUrl}" alt="${comment.username}" class="comment-avatar" loading="lazy">
                <div class="comment-content">
                    <h4>@${comment.username}</h4>
                    <p>${comment.text}</p>
                </div>
            `;
            commentsList.appendChild(commentEl);
        });
    }

    // ── Giveaway / Roulette ────────────────────────────────────────────────────
    const modal     = document.getElementById('winner-modal');
    const closeModal= document.getElementById('close-modal');
    let isDrawing   = false;

    drawButton.addEventListener('click', () => {
        if (isDrawing) return;
        if (!currentPostData || currentPostData.comments.length === 0) {
            showError(t('loadFirst'));
            return;
        }

        isDrawing = true;
        drawButton.classList.add('spinning');
        const btnText = drawButton.querySelector('.btn-text');
        if (btnText) btnText.textContent = t('drawingBtn');

        const commentElements = document.querySelectorAll('.comment-item');
        let rotations = 0;
        const maxRotations = 40;
        let currentIdx = 0;
        let speed = 50;

        const spin = () => {
            commentElements.forEach(el => el.classList.remove('active'));
            currentIdx = Math.floor(Math.random() * commentElements.length);
            const activeEl = commentElements[currentIdx];
            activeEl.classList.add('active');
            activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });

            rotations++;
            if (rotations < maxRotations) {
                if (rotations > maxRotations * 0.7) speed += 30;
                setTimeout(spin, speed);
            } else {
                finishDraw(currentPostData.comments[currentIdx]);
            }
        };
        setTimeout(spin, speed);
    });

    function finishDraw(winner) {
        setTimeout(() => {
            isDrawing = false;
            drawButton.classList.remove('spinning');
            const btnText = drawButton.querySelector('.btn-text');
            if (btnText) btnText.textContent = t('drawBtn');

            document.getElementById('winner-username').textContent = `@${winner.username}`;
            document.getElementById('winner-comment-text').textContent = `"${winner.text}"`;

            const winnerAvatar = winner.profile_pic
                ? winner.profile_pic
                : `https://ui-avatars.com/api/?name=${encodeURIComponent(winner.username)}&background=random&color=fff`;
            document.getElementById('winner-avatar-img').src = winnerAvatar;

            // Re-apply i18n for winner title (may have changed lang since load)
            const winnerTitle = document.getElementById('winner-title');
            if (winnerTitle) winnerTitle.innerHTML = t('winnerTitle');

            createConfetti();
            modal.classList.add('show');
        }, 800);
    }

    closeModal.addEventListener('click', () => {
        modal.classList.remove('show');
        document.getElementById('confetti').innerHTML = '';
    });

    function createConfetti() {
        const container = document.getElementById('confetti');
        const colors = ['#FF3366', '#FF9933', '#FFD700', '#00E5FF', '#BD00FF'];
        for (let i = 0; i < 60; i++) {
            const el = document.createElement('div');
            el.className = 'confetti';
            el.style.left = `${Math.random() * 100}%`;
            el.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
            el.style.animationDuration = `${Math.random() * 2 + 1.5}s`;
            el.style.animationDelay = `${Math.random() * 0.5}s`;
            container.appendChild(el);
        }
    }
});

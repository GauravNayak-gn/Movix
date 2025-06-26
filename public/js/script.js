document.addEventListener('DOMContentLoaded', () => {
    // --- Logic for Like/Watch Later Buttons (This part is correct from before) ---
    document.body.addEventListener('click', async (event) => {
        const button = event.target.closest('.like-btn, .watch-later-btn');
        if (!button) return;

        const { movieId, mediaType, listType } = button.dataset;

        try {
            const response = await fetch('/list/toggle', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ movieId, mediaType, listType }),
            });
            const result = await response.json();
            
            if (response.ok && result.success) {
                button.classList.toggle('active');

                const urlParams = new URLSearchParams(window.location.search);
                const currentFilter = urlParams.get('filter');

                if (result.action === 'removed' && currentFilter && listType.startsWith(currentFilter)) {
                    const cardColumn = button.closest('.col');
                    if (cardColumn) {
                        cardColumn.style.transition = 'opacity 0.3s ease';
                        cardColumn.style.opacity = '0';
                        setTimeout(() => cardColumn.remove(), 300);
                    }
                }
            } else {
                console.error('Failed to toggle list item:', result.message || 'Unknown error');
            }
        } catch (error) {
            console.error('There was a problem with the fetch operation:', error);
        }
    });

    // --- Logic for Infinite Scroll ---
    const trigger = document.getElementById('load-more-trigger');
    const urlParams = new URLSearchParams(window.location.search);
    const currentFilter = urlParams.get('filter');

    // --- KILL SWITCH ---
    // If we are on a filter page OR the trigger element doesn't exist,
    // do not set up the infinite scroll.
    if (currentFilter || !trigger) {
        console.log('On a filter page or no trigger found. Infinite scroll disabled.');
        if (trigger) trigger.remove(); // Defensively remove the trigger if it exists.
        return; // EXIT here.
    }

    // This code below will now ONLY run on pages without a filter.
    console.log('Setting up infinite scroll...');
    let currentPage = 1;
    let isLoading = false;
    let queryParams = '';

    if (trigger.dataset.endpoint === 'search') {
        const query = urlParams.get('query');
        queryParams = `&query=${encodeURIComponent(query)}`;
    }

    const loadMoreContent = async () => {
        if (isLoading) return;
        isLoading = true;
        currentPage++;

        const endpoint = trigger.dataset.endpoint;
        const gridContainer = document.getElementById('movie-grid-container');

        try {
            const response = await fetch(`/api/load-more?endpoint=${endpoint}&page=${currentPage}${queryParams}`);
            const data = await response.json();
            if (data.success && data.html) {
                gridContainer.insertAdjacentHTML('beforeend', data.html);
            }
            if (!data.hasMore) {
                observer.unobserve(trigger);
                trigger.style.display = 'none';
            }
        } catch (error) {
            console.error('Failed to load more content:', error);
        } finally {
            isLoading = false;
        }
    };

    const observer = new IntersectionObserver((entries) => {
        if (entries[0].isIntersecting) {
            loadMoreContent();
        }
    }, { rootMargin: '0px 0px 200px 0px' });

    observer.observe(trigger);
});
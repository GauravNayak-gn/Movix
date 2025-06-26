document.addEventListener('DOMContentLoaded', () => {
    // --- Logic for Like/Watch Later Buttons ---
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
            if (!response.ok) throw new Error('Network response was not ok');
            const result = await response.json();
            if (result.success) {
                button.classList.toggle('active');
            } else {
                console.error('Failed to toggle list item:', result.message);
            }
        } catch (error) {
            console.error('There was a problem with the fetch operation:', error);
        }
    });

    // --- Logic for Infinite Scroll ---
    const trigger = document.getElementById('load-more-trigger');
    if (!trigger) return; // Exit if the trigger element isn't on the page

    let currentPage = 1;
    let isLoading = false;

    // For search pages, we need to get the query from the URL
    if (trigger.dataset.endpoint === 'search') {
        const urlParams = new URLSearchParams(window.location.search);
        const query = urlParams.get('query');
        trigger.dataset.queryParams = `&query=${encodeURIComponent(query)}`;
    }

    const loadMoreContent = async () => {
        if (isLoading) return;
        isLoading = true;
        currentPage++;

        const endpoint = trigger.dataset.endpoint;
        const queryParams = trigger.dataset.queryParams || '';
        const gridContainer = document.getElementById('movie-grid-container');

        try {
            const response = await fetch(`/api/load-more?endpoint=${endpoint}&page=${currentPage}${queryParams}`);
            const data = await response.json();

            if (data.success && data.html) {
                gridContainer.insertAdjacentHTML('beforeend', data.html);
            }

            if (!data.hasMore) {
                observer.unobserve(trigger); // Stop observing if no more content
                trigger.style.display = 'none'; // Hide the trigger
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
    }, {
        rootMargin: '0px 0px 200px 0px', // Trigger when 200px from the bottom
    });

    observer.observe(trigger);
});
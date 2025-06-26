document.addEventListener('DOMContentLoaded', () => {
    // Use event delegation for list buttons
    document.body.addEventListener('click', async (event) => {
        const button = event.target.closest('.like-btn, .watch-later-btn');
        if (!button) return;

        const { movieId, mediaType, listType } = button.dataset;

        try {
            const response = await fetch('/list/toggle', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ movieId, mediaType, listType }),
            });

            if (!response.ok) {
                throw new Error('Network response was not ok');
            }

            const result = await response.json();

            if (result.success) {
                // Toggle the 'active' class on the button for immediate feedback
                button.classList.toggle('active');
            } else {
                console.error('Failed to toggle list item:', result.message);
            }
        } catch (error) {
            console.error('There was a problem with the fetch operation:', error);
        }
    });
});
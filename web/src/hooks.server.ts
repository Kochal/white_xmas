// The 404.html fallback (adapter-static) is the only page rendered without a route. Search
// engines must not index it, whatever URL it is served for, so it gets noindex and a title
// in its static HTML, before any script runs.
import { building } from '$app/env';
import type { Handle } from '@sveltejs/kit/hooks';

export const handle: Handle = ({ event, resolve }) => {
	if (!building || event.route.id !== null) return resolve(event);
	return resolve(event, {
		transformPageChunk: ({ html }) =>
			html.replace(
				'</head>',
				'<meta name="robots" content="noindex" />\n\t\t<title>Page not found · White Christmas</title>\n\t</head>'
			)
	});
};

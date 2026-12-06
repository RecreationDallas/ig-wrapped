// Builds a small fake Instagram export on disk, in the shapes Instagram really uses.
// Usage: node tests/sample-export.mjs OUT_DIR [YEAR]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function sampleFiles(year = new Date().getFullYear()) {
  const t = (month, day, hour = 12) => Math.floor(new Date(year, month - 1, day, hour).getTime() / 1000);
  const old = Math.floor(new Date(year - 2, 5, 1).getTime() / 1000);
  const moji = (s) => Buffer.from(s, 'utf8').toString('latin1'); // how Instagram mangles accents
  const base = 'your_instagram_activity';
  const files = {};
  files['personal_information/personal_information/personal_information.json'] = {
    profile_user: [{ string_map_data: { Username: { value: 'sample.handle' }, Name: { value: moji('Zoë Sample') } } }],
  };
  files[`${base}/media/posts_1.json`] = [
    { media: [{ uri: 'media/posts/a.jpg', creation_timestamp: t(3, 4, 9), title: 'Solo photo' }] },
    { title: 'A carousel', creation_timestamp: t(3, 20, 18), media: [{ uri: 'a.jpg', creation_timestamp: t(3, 20, 18) }, { uri: 'b.jpg', creation_timestamp: t(3, 20, 18) }] },
    { media: [{ uri: 'media/posts/c.mp4', creation_timestamp: t(7, 1, 18), title: 'A video' }] },
    { media: [{ uri: 'media/posts/old.jpg', creation_timestamp: old, title: 'Old' }] },
  ];
  files[`${base}/media/reels.json`] = { ig_reels_media: [{ media: [{ uri: 'r1.mp4', creation_timestamp: t(3, 9, 18), title: 'Reel one' }] }, { media: [{ uri: 'r2.mp4', creation_timestamp: t(11, 2, 18), title: 'Reel two' }] }] };
  files[`${base}/media/stories.json`] = { ig_stories: [{ uri: 's1.jpg', creation_timestamp: t(4, 1), title: '' }, { uri: 's2.jpg', creation_timestamp: t(4, 2), title: '' }, { uri: 's3.jpg', creation_timestamp: old, title: '' }] };
  files[`${base}/likes/liked_posts.json`] = {
    likes_media_likes: [
      { title: 'friend1', string_list_data: [{ href: 'https://www.instagram.com/p/x/', value: '👍', timestamp: t(2, 1) }] },
      { title: 'friend2', string_list_data: [{ href: 'https://www.instagram.com/p/y/', value: '👍', timestamp: t(2, 2) }] },
      { title: 'friend3', string_list_data: [{ href: 'https://www.instagram.com/p/z/', value: '👍', timestamp: old }] },
      // newer shape
      { timestamp: t(8, 8), media: [], label_values: [{ label: 'URL', value: 'https://www.instagram.com/p/w/' }] },
    ],
  };
  files[`${base}/comments/post_comments_1.json`] = [
    { string_map_data: { Comment: { value: 'Nice' }, 'Media Owner': { value: 'friend1' }, Time: { timestamp: t(5, 5) } } },
    { string_map_data: { Comment: { value: 'Old one' }, 'Media Owner': { value: 'friend1' }, Time: { timestamp: old } } },
  ];
  files[`${base}/comments/reels_comments.json`] = { comments_reels_comments: [{ string_map_data: { Comment: { value: 'Ha' }, Time: { timestamp: t(6, 6) } } }] };
  files[`${base}/saved/saved_posts.json`] = { saved_saved_media: [{ title: 'chef', string_map_data: { 'Saved on': { href: 'https://www.instagram.com/p/s/', timestamp: t(9, 9) } } }] };
  files[`${base}/story_interactions/story_likes.json`] = { story_activities_story_likes: [{ title: 'friend1', string_list_data: [{ timestamp: t(1, 15) }] }] };
  files['connections/followers_and_following/followers_1.json'] = [
    { title: '', media_list_data: [], string_list_data: [{ href: 'https://www.instagram.com/a', value: 'a', timestamp: t(1, 2) }] },
    { title: '', media_list_data: [], string_list_data: [{ href: 'https://www.instagram.com/b', value: 'b', timestamp: t(10, 2) }] },
    { title: '', media_list_data: [], string_list_data: [{ href: 'https://www.instagram.com/c', value: 'c', timestamp: old }] },
  ];
  files['connections/followers_and_following/following.json'] = { relationships_following: [{ title: 'd', string_list_data: [{ href: 'https://www.instagram.com/d', timestamp: t(2, 2) }] }] };
  const msg = (who, month, day) => ({ sender_name: who, timestamp_ms: t(month, day) * 1000, content: 'hi' });
  files[`${base}/messages/inbox/sam_123/message_1.json`] = { participants: [{ name: 'Sam' }, { name: moji('Zoë Sample') }], title: 'Sam', messages: [msg(moji('Zoë Sample'), 3, 1), msg('Sam', 3, 1), msg(moji('Zoë Sample'), 3, 2)] };
  files[`${base}/messages/inbox/sam_123/message_2.json`] = { participants: [{ name: 'Sam' }, { name: moji('Zoë Sample') }], title: 'Sam', messages: [{ sender_name: 'Sam', timestamp_ms: old * 1000, content: 'old' }] };
  files[`${base}/messages/inbox/crew_456/message_1.json`] = { participants: [{ name: 'Sam' }, { name: 'Jo' }, { name: moji('Zoë Sample') }], title: 'Crew', messages: [msg('Jo', 4, 1), msg(moji('Zoë Sample'), 4, 1)] };
  return files;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const out = process.argv[2];
  if (!out) throw new Error('Usage: node tests/sample-export.mjs OUT_DIR [YEAR]');
  for (const [path, json] of Object.entries(sampleFiles(Number(process.argv[3]) || undefined))) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), JSON.stringify(json));
  }
  console.log(`Wrote sample export to ${out}`);
}

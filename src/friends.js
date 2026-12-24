/**
 * 专属好友配置表（?friend=<id> 切换；默认展示通用 8 张冬日插画）
 */
export const DEFAULT_FRIEND = {
    id: 'default',
    brandTitle: '翡翠星愿',
    brandSub: '一点星光，满载冬日回忆。',
    greeting: {
        headline: '愿这个冬天的星光与温暖，始终落在你温柔的眉眼间。',
        subline: '祝你 Merry Christmas，平安喜乐，岁岁常欢愉，万事皆胜意。',
        badges: ['✦ 温暖心愿', '✦ 平安喜乐', '✦ 冬日星辰', '✦ 治愈时刻', '✦ 节日欢愉', '✦ 岁岁年年'],
    },
    photos: [
        { src: './assets/photos/04-gongzhangsanmu.jpg', title: '弓长三木', focusY: 0.25 },
        { src: './assets/photos/01-kamingo.jpg', title: 'Kamingo', focusY: 0.22 },
        { src: './assets/photos/02-gongzi.jpg', title: '公子', focusY: 0.15 },
        { src: './assets/photos/03-jijigugu.jpg', title: '叽叽咕咕', focusY: 0.05 },
        { src: './assets/photos/05-benru.jpg', title: '本入', focusY: 0.22 },
        { src: './assets/photos/06-leledawang.jpg', title: '楽楽大王', focusY: 0.0 },
        { src: './assets/photos/07-shenzhensuobo.jpg', title: '深圳索博', focusY: 0.12 },
        { src: './assets/photos/08-xianggege.jpg', title: '翔哥哥', focusY: 0.35 },
        { src: './assets/photos/09-wenjie.jpg', title: '小伊唯', focusY: 0.15 },
        { src: './assets/photos/10-hongjunfan.jpg', title: '红军饭', focusY: 0.18 },
    ],
};

export const FRIENDS = {
    xiaoming: {
        brandTitle: '致 · 小明',
        brandSub: '2026 圣诞快乐 · 专属翡翠星愿',
        greeting: {
            headline: '小明，愿这棵翡翠圣诞树的星光，照亮你新年的每一天。',
            subline: '谢谢你这一年的陪伴，祝你 Merry Christmas，永远开心自由、万事顺遂！',
            badges: ['✦ 专属星愿', '✦ 圣诞快乐', '✦ 岁岁常欢愉', '✦ 永远热忱', '✦ 平安顺遂', '✦ 友谊长存'],
        },
        photos: [],
    },
};

export function resolveFriendProfile(search = typeof location !== 'undefined' ? location.search : '') {
    const key = (new URLSearchParams(search || '').get('friend') || '').trim().toLowerCase();
    const c = key && Object.prototype.hasOwnProperty.call(FRIENDS, key) ? FRIENDS[key] : null;
    const g = DEFAULT_FRIEND.greeting;
    return {
        id: c ? key : DEFAULT_FRIEND.id,
        brandTitle: c?.brandTitle || DEFAULT_FRIEND.brandTitle,
        brandSub: c?.brandSub || DEFAULT_FRIEND.brandSub,
        greeting: {
            headline: c?.greeting?.headline || g.headline,
            subline: c?.greeting?.subline || g.subline,
            badges: Array.isArray(c?.greeting?.badges) && c.greeting.badges.length ? [...c.greeting.badges] : [...g.badges],
        },
        photos: Array.isArray(c?.photos) && c.photos.length ? [...c.photos] : [...DEFAULT_FRIEND.photos],
    };
}

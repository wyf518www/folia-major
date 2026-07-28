const protobuf = require('protobufjs');

// electron/biliDmV2.cjs
// Minimal AynaLivePlayer-compatible schema for Bilibili's base64 dm_v2 payload.

const root = new protobuf.Root();
const medalType = new protobuf.Type('Medal')
    .add(new protobuf.Field('level', 1, 'int32'))
    .add(new protobuf.Field('name', 2, 'string'))
    .add(new protobuf.Field('privilege', 9, 'int32'));
const userType = new protobuf.Type('User')
    .add(new protobuf.Field('uid', 1, 'uint32'))
    .add(new protobuf.Field('name', 2, 'string'))
    .add(new protobuf.Field('medal', 11, 'Medal'));
const dmType = new protobuf.Type('Dm')
    .add(new protobuf.Field('midHash', 5, 'string'))
    .add(new protobuf.Field('content', 6, 'string'))
    .add(new protobuf.Field('user', 20, 'User'));

root.add(medalType).add(userType).add(dmType).resolveAll();

// Decodes only identity, content, and permission fields needed by Folia.
const decodeBiliDmV2 = (base64Payload) => {
    if (typeof base64Payload !== 'string' || !base64Payload.trim()) return null;
    try {
        const decoded = dmType.decode(Buffer.from(base64Payload, 'base64'));
        const user = decoded.user || null;
        const medal = user && user.medal ? user.medal : null;
        return {
            content: typeof decoded.content === 'string' ? decoded.content : '',
            userHash: typeof decoded.midHash === 'string' ? decoded.midHash : '',
            uid: Number(user && user.uid) || 0,
            uname: typeof (user && user.name) === 'string' ? user.name.trim() : '',
            guardLevel: Number(medal && medal.privilege) || 0,
            medalName: typeof (medal && medal.name) === 'string' ? medal.name.trim() : '',
            medalLevel: Number(medal && medal.level) || 0,
        };
    } catch (_error) {
        return null;
    }
};

module.exports = { decodeBiliDmV2 };

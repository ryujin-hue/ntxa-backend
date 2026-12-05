const router = require('express').Router();
router.use('/bots', require('./bots'));
router.use('/external', require('./external'));
router.use('/groups', require('./groups'));
router.use('/broadcast', require('./broadcast'));
router.use('/stickers', require('./stickers'));
router.use('/', require('./system'));
module.exports = router;

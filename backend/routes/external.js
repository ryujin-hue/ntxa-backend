const router = require('express').Router();
const external = require('../services/external');
const { projectZip } = require('../middleware/upload');
const { HttpError, wrap } = require('../utils/errors');
const v = require('../utils/validate');

router.get('/', wrap(async (req, res) => res.json(external.list())));

router.post('/', projectZip, wrap(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Pilih file ZIP project terlebih dahulu.');
  const name = v.text(req.body.name, { field: 'Nama project', required: true, max: 60 });
  res.status(201).json(await external.createFromZip({ file: req.file, name }));
}));

router.get('/:id', wrap(async (req, res) => res.json(external.detail(v.id(req.params.id)))));

router.put('/:id/env', wrap(async (req, res) => {
  res.json({ env: external.setEnv(v.id(req.params.id), req.body.vars) });
}));

router.post('/:id/install', wrap(async (req, res) => {
  await external.install(v.id(req.params.id), { allowScripts: v.bool(req.body.allowScripts) });
  res.json({ ok: true });
}));
router.post('/:id/start', wrap(async (req, res) => {
  await external.start(v.id(req.params.id), { ack: v.bool(req.body.ack) });
  res.json({ ok: true });
}));
router.post('/:id/stop', wrap(async (req, res) => {
  await external.stop(v.id(req.params.id));
  res.json({ ok: true });
}));
router.post('/:id/restart', wrap(async (req, res) => {
  await external.restart(v.id(req.params.id));
  res.json({ ok: true });
}));
router.delete('/:id', wrap(async (req, res) => {
  await external.remove(v.id(req.params.id));
  res.json({ ok: true });
}));

module.exports = router;

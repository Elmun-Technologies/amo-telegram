// Vidjet faqat Sources API talabi uchun kerak (manifest: lead_sources).
// Hamma mantiq backend'da, shuning uchun bu yerda hech qanday sir yoki so'rov yo'q.
define([], function () {
  return function () {
    var done = function () {
      return true;
    };

    this.callbacks = {
      settings: done,
      init: done,
      bind_actions: done,
      render: done,
      onSave: done,
      destroy: function () {},
    };

    return this;
  };
});

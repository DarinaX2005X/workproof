// Hosted build only: a permanent note and a reset on the sign-in screen.
(() => {
  const add = () => {
    const form = document.querySelector('.door-form')
    if (!form || form.querySelector('.hosted-note')) return
    const note = document.createElement('div')
    note.className = 'hosted-note'
    const text = document.createElement('p')
    text.textContent = 'This demo uses fictional people. Everything stays in this browser, and nothing you enter should be real.'
    const reset = document.createElement('button')
    reset.type = 'button'
    reset.className = 'hosted-reset'
    reset.textContent = 'Reset demo'
    reset.addEventListener('click', async () => {
      reset.disabled = true
      try { await fetch('/__reset', {method: 'POST', headers: {'X-Workproof': '1'}}) } catch {}
      location.assign('/')
    })
    note.append(text, reset)
    form.append(note)
  }
  new MutationObserver(add).observe(document.body, {childList: true, subtree: true})
  add()
})()

import { expect, test } from './fixtures'

/**
 * Dictation end to end in a real browser, with Chromium's synthetic microphone: getUserMedia, MediaRecorder
 * with a supported format, the level meter, the multipart upload and the insertion at the cursor.
 * The transcript comes from the sample back end. Nothing is submitted.
 */
test('dictation records, transcribes and inserts at the cursor without submitting', async ({ page, context, baseURL, watched }) => {
  await context.grantPermissions(['microphone'], { origin: baseURL })
  await page.goto('/ask')
  const field = page.getByRole('textbox', { name: 'What do you want from these documents?' })
  // The caret goes between the two spaces: the dictated sentence belongs in the middle of the text.
  await field.fill('Please:  Thank you.')
  await field.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(8, 8))

  await page.getByRole('button', { name: 'Dictate' }).click()
  await expect(page.getByText('Recording', { exact: true })).toBeVisible()
  await expect(page.getByRole('meter', { name: 'Input level' })).toBeVisible()
  await expect(page.getByRole('timer', { name: 'Recording time' })).toHaveText(/0:0[1-9]/, { timeout: 5000 })
  // The synthetic microphone produces a tone, so the meter must move off zero.
  await expect.poll(async () => Number(await page.getByRole('meter', { name: 'Input level' }).getAttribute('aria-valuenow'))).toBeGreaterThan(0)

  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(field).toHaveValue('Please: Extract invoice number, date and total from every invoice. Thank you.')
  expect(await field.evaluate((element: HTMLTextAreaElement) => element.selectionStart)).toBe('Please: Extract invoice number, date and total from every invoice.'.length)
  await expect(field).toBeFocused()
  // The transcript is only placed in the field: no plan was requested.
  await expect(page.getByRole('region', { name: 'Plan' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Dictate' })).toBeVisible()
  expect(watched.errors).toEqual([])
})

test('Esc cancels a recording and leaves the request untouched', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['microphone'], { origin: baseURL })
  await page.goto('/ask')
  const field = page.getByRole('textbox', { name: 'What do you want from these documents?' })
  await field.fill('Keep this.')
  await page.getByRole('button', { name: 'Dictate' }).click()
  await expect(page.getByText('Recording', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Dictate' })).toBeVisible()
  await expect(field).toHaveValue('Keep this.')
})

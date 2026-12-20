export async function pipeline(source, dest) {
  try {
    for await (const chunk of source) dest.write(chunk)
    dest.end()
  } catch (error) { dest.destroy(error); throw error }
}
export default {pipeline}

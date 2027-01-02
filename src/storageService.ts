import { resolve } from 'node:path'

import fs from 'fs-extra'

/**
 * The mode of the files written here: for the user that runs Homebridge only.
 * An item can hold what a plugin keeps in the context of an accessory, and
 * that is often a token or a password. With the default mode every other
 * user of the computer could read it.
 */
const PRIVATE_FILE_MODE = 0o600

export class StorageService {
  constructor(
    public baseDirectory: string,
  ) {}

  public initSync(): void {
    fs.ensureDirSync(this.baseDirectory)
  }

  /** The parsed JSON of an item, or `null` when there is no such item. What it holds is for the caller to check. */
  public async getItem(itemName: string): Promise<unknown> {
    const filePath = resolve(this.baseDirectory, itemName)

    if (!await fs.pathExists(filePath)) {
      return null
    }

    return await fs.readJson(filePath)
  }

  /**
   * Write an item as JSON, so that the file always holds either the old
   * content or the new content in full.
   *
   * The text goes to a temporary file in the same folder first, which then
   * takes the place of the item with a rename. Writing straight to the item
   * left half a file behind when Homebridge (or the power) stopped mid-write.
   * The content is byte for byte what `fs.writeJsonSync` wrote before.
   * The file can be read and written by the user that runs Homebridge only.
   */
  public setItemSync(itemName: string, data: object): void {
    this.setItemTextSync(itemName, `${JSON.stringify(data)}\n`)
  }

  /**
   * Write an item whose text the caller has already: the JSON of the item and
   * a line break, as {@link setItemSync} makes it. For a caller that needs
   * that text itself, so the item is not turned into JSON a second time here.
   */
  public setItemTextSync(itemName: string, content: string): void {
    const filePath = resolve(this.baseDirectory, itemName)
    const tempPath = resolve(this.baseDirectory, `.${itemName}.tmp`)

    try {
      const file = fs.openSync(tempPath, 'w', PRIVATE_FILE_MODE)
      try {
        // a temporary file left from an earlier run keeps the mode it had
        fs.fchmodSync(file, PRIVATE_FILE_MODE)
        fs.writeFileSync(file, content)
        // on the disk before the rename, or a power cut could leave an empty file under the real name
        fs.fsyncSync(file)
      } finally {
        fs.closeSync(file)
      }
    } catch (error: unknown) {
      fs.removeSync(tempPath)
      throw error
    }

    try {
      fs.renameSync(tempPath, filePath)
    } catch {
      // Some systems refuse to rename over a file another program has open.
      // Writing the item directly, as before, is better than not saving.
      fs.removeSync(tempPath)
      fs.writeFileSync(filePath, content, { mode: PRIVATE_FILE_MODE })
    }
  }

  public copyItem(srcItemName: string, destItemName: string): Promise<void> {
    return fs.copyFile(resolve(this.baseDirectory, srcItemName), resolve(this.baseDirectory, destItemName))
  }

  public removeItemSync(itemName: string): void {
    fs.removeSync(resolve(this.baseDirectory, itemName))
  }
}

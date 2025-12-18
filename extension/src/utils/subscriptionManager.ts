// Subscription Manager - Manages unsubscribed addresses in Chrome Storage

export interface UnsubscribedAddress {
  email: string;
  domain: string;
  unsubscribedAt: number;
  unsubscribeLink?: string;
}

const STORAGE_KEY = 'gmail_unsubscribed_addresses';

class SubscriptionManager {
  /**
   * Get all unsubscribed addresses from storage
   */
  async getUnsubscribedAddresses(): Promise<UnsubscribedAddress[]> {
    return new Promise((resolve) => {
      chrome.storage.local.get([STORAGE_KEY], (result) => {
        if (chrome.runtime.lastError) {
          console.error('Failed to load unsubscribed addresses:', chrome.runtime.lastError);
          resolve([]);
          return;
        }

        const addresses = result[STORAGE_KEY] || [];
        resolve(Array.isArray(addresses) ? addresses : []);
      });
    });
  }

  /**
   * Check if an email address is unsubscribed
   */
  async isUnsubscribed(email: string): Promise<boolean> {
    const addresses = await this.getUnsubscribedAddresses();
    return addresses.some(addr => addr.email === email);
  }

  /**
   * Mark an address as unsubscribed
   */
  async markAsUnsubscribed(
    email: string,
    domain: string,
    unsubscribeLink?: string
  ): Promise<boolean> {
    try {
      const addresses = await this.getUnsubscribedAddresses();
      
      // Check if already exists
      if (addresses.some(addr => addr.email === email)) {
        console.log(`Address ${email} is already in unsubscribe list`);
        return true;
      }

      // Add new address
      const newAddress: UnsubscribedAddress = {
        email,
        domain,
        unsubscribedAt: Date.now(),
        unsubscribeLink
      };

      addresses.push(newAddress);

      // Save to storage
      return new Promise((resolve) => {
        chrome.storage.local.set({ [STORAGE_KEY]: addresses }, () => {
          if (chrome.runtime.lastError) {
            console.error('Failed to save unsubscribed address:', chrome.runtime.lastError);
            resolve(false);
            return;
          }
          console.log(`Marked ${email} as unsubscribed`);
          resolve(true);
        });
      });
    } catch (error) {
      console.error('Error marking address as unsubscribed:', error);
      return false;
    }
  }

  /**
   * Remove an address from unsubscribe list
   */
  async removeUnsubscribed(email: string): Promise<boolean> {
    try {
      const addresses = await this.getUnsubscribedAddresses();
      const filtered = addresses.filter(addr => addr.email !== email);

      return new Promise((resolve) => {
        chrome.storage.local.set({ [STORAGE_KEY]: filtered }, () => {
          if (chrome.runtime.lastError) {
            console.error('Failed to remove unsubscribed address:', chrome.runtime.lastError);
            resolve(false);
            return;
          }
          resolve(true);
        });
      });
    } catch (error) {
      console.error('Error removing unsubscribed address:', error);
      return false;
    }
  }

  /**
   * Filter out unsubscribed addresses from a list
   */
  async filterUnsubscribed<T extends { email: string }>(items: T[]): Promise<T[]> {
    const unsubscribed = await this.getUnsubscribedAddresses();
    const unsubscribedEmails = new Set(unsubscribed.map(addr => addr.email));
    return items.filter(item => !unsubscribedEmails.has(item.email));
  }
}

export const subscriptionManager = new SubscriptionManager();


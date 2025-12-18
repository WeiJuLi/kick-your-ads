import React, { useState, useEffect } from 'react';
import SubscriptionItem from './SubscriptionItem';
import './SubscriptionsPanel.css';
import { gmailApi } from '../utils/gmailApi';
import { subscriptionManager } from '../utils/subscriptionManager';
import { ProcessedEmail } from '../types/gmail';

interface SubscriptionItem {
  brand: string;
  email: string;
  domain: string;
  logoUrl?: string;
  messageIds: string[];
  unsubscribeLink?: string;
}

const BATCH_SIZE = 200;
const BATCH_DELETE_SIZE = 1000;
const EMAIL_BATCH_SIZE = 20;
const EMAIL_CONCURRENCY = 2;
const BATCH_DELAY_MS = 500;

// Function to refresh Gmail page by clicking the refresh button
const refreshGmailPage = async (): Promise<void> => {
  // Wait a bit for Gmail API to process the deletion
  // Increase wait time to ensure deletion is fully processed
  await new Promise(resolve => setTimeout(resolve, 2000));
  
  console.log('🔄 Starting Gmail refresh process...');

  // Store current URL and email count for comparison
  const currentUrl = window.location.href;
  const currentHash = window.location.hash;
  
  // Try to get current email count in the list (if available)
  const getEmailCount = (): number => {
    try {
      // Gmail email list container selectors
      const emailListSelectors = [
        'div[role="main"] table tbody tr',
        'div[role="main"] div[role="tabpanel"] tbody tr',
        'table[role="grid"] tbody tr',
      ];
      
      for (const selector of emailListSelectors) {
        const emails = document.querySelectorAll(selector);
        if (emails.length > 0) {
          return emails.length;
        }
      }
    } catch (error) {
      console.warn('Could not get email count:', error);
    }
    return -1;
  };

  const initialEmailCount = getEmailCount();
  console.log('Initial email count:', initialEmailCount);

  // Method 0: Use history.replaceState to update URL without page reload (Primary method)
  // Strategy: Add a timestamp parameter to hash to trigger refresh without changing the view
  if (currentHash) {
    console.log('🔄 Using history.replaceState to refresh (primary method)...');
    const baseUrl = currentUrl.split('#')[0];
    const originalHash = currentHash;
    
    // Strategy: Add a timestamp parameter to force Gmail to refresh
    // This avoids visual jumping by staying on the same page
    const timestamp = Date.now();
    const hashWithTimestamp = originalHash.includes('?') 
      ? `${originalHash}&_refresh=${timestamp}`
      : `${originalHash}?_refresh=${timestamp}`;
    
    // Update hash with timestamp parameter
    window.history.replaceState(null, '', baseUrl + hashWithTimestamp);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    
    // Wait a bit for Gmail to process
    await new Promise(resolve => setTimeout(resolve, 200));
    
    // Remove timestamp parameter to restore clean hash
    window.history.replaceState(null, '', baseUrl + originalHash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    
    // Also try to trigger Gmail's internal navigation events
    const locationEvent = new Event('locationchange', { bubbles: true });
    window.dispatchEvent(locationEvent);
    
    console.log(`Refreshed via hash parameter: ${originalHash} -> ${hashWithTimestamp} -> ${originalHash}`);
    
    // Wait and check if Gmail refreshed
    let refreshDetected = false;
    for (let checkAttempt = 0; checkAttempt < 8; checkAttempt++) {
      await new Promise(resolve => setTimeout(resolve, 600));
      
      const newEmailCount = getEmailCount();
      const currentEmailElements = document.querySelectorAll('div[role="main"] table tbody tr, div[role="main"] div[role="tabpanel"] tbody tr, table[role="grid"] tbody tr');
      
      // Check if email count changed (deleted emails should reduce count)
      const emailCountChanged = initialEmailCount >= 0 && newEmailCount !== initialEmailCount && newEmailCount >= 0;
      // Check if DOM structure changed significantly
      const domChanged = initialEmailCount >= 0 && currentEmailElements.length !== initialEmailCount && currentEmailElements.length >= 0;
      
      if (emailCountChanged || domChanged) {
        console.log('✅ History replaceState refresh successful!');
        console.log(`Email count: ${initialEmailCount} -> ${newEmailCount}`);
        refreshDetected = true;
        break;
      }
    }
    
    if (refreshDetected) {
      return;
    }
    
    console.log('⚠️ History replaceState did not trigger refresh, trying other methods...');
  }

  // Method 1: Try keyboard shortcut (R key) - reliable method
  // Gmail uses 'r' key to refresh the current view
  console.log('🔄 Trying keyboard shortcut (R key) to refresh...');
  try {
    // Focus on the main content area first
    const mainContent = document.querySelector('div[role="main"]') as HTMLElement || document.body;
    if (mainContent && typeof mainContent.focus === 'function') {
      mainContent.focus();
    }
    await new Promise(resolve => setTimeout(resolve, 100));
    
    // Dispatch R key event
    const keyEvent = new KeyboardEvent('keydown', {
      key: 'r',
      code: 'KeyR',
      keyCode: 82,
      which: 82,
      bubbles: true,
      cancelable: true,
      view: window
    });
    
    mainContent.dispatchEvent(keyEvent);
    document.dispatchEvent(keyEvent);
    window.dispatchEvent(keyEvent);
    
    console.log('✅ Dispatched R key event');
    
    // Wait and check if refresh happened
    let refreshDetected = false;
    for (let checkAttempt = 0; checkAttempt < 6; checkAttempt++) {
      await new Promise(resolve => setTimeout(resolve, 800));
      
      const newEmailCount = getEmailCount();
      const currentEmailElements = document.querySelectorAll('div[role="main"] table tbody tr, div[role="main"] div[role="tabpanel"] tbody tr, table[role="grid"] tbody tr');
      
      // Check if email count changed (deleted emails should reduce count)
      const emailCountChanged = initialEmailCount >= 0 && newEmailCount !== initialEmailCount && newEmailCount >= 0;
      // Check if DOM structure changed significantly
      const domChanged = initialEmailCount >= 0 && currentEmailElements.length !== initialEmailCount && currentEmailElements.length >= 0;
      
      if (emailCountChanged || domChanged) {
        console.log('✅ Keyboard shortcut (R) refresh successful!');
        console.log(`Email count: ${initialEmailCount} -> ${newEmailCount}`);
        refreshDetected = true;
        break;
      }
    }
    
    if (refreshDetected) {
      return;
    }
    
    console.log('⚠️ Keyboard shortcut did not trigger refresh, trying other methods...');
  } catch (e) {
    console.log('Keyboard shortcut method failed:', e);
  }

  // Possible selectors for Gmail refresh button
  // Based on actual Gmail HTML structure:
  // <div class="T-I J-J5-Ji nu T-I-ax7 L3 T-I-Zf-aw2" role="button" data-tooltip="重新整理" aria-label="重新整理">
  //   <div class="asa"><div class="asf T-I-J3 J-J5-Ji"></div></div>
  // </div>
  const refreshButtonSelectors = [
    // Gmail specific selectors with data-tooltip (supports both Chinese and English)
    'div[role="button"][data-tooltip*="重新整理"]',
    'div[role="button"][data-tooltip*="Refresh"]',
    'div[role="button"][data-tooltip*="refresh"]',
    'div[role="button"][aria-label*="重新整理"]',
    'div[role="button"][aria-label*="Refresh"]',
    'div[role="button"][aria-label*="refresh"]',
    // Gmail class-based selectors
    'div.T-I.J-J5-Ji[role="button"]',
    'div.T-I[role="button"][data-tooltip]',
    // Nested structure selectors
    'div.asa',
    'div.asa > div.asf',
    'div[class*="asa"]',
    'div[class*="asf"]',
    // Standard selectors
    'button[aria-label*="Refresh"]',
    'button[aria-label*="refresh"]',
    'button[title*="Refresh"]',
    'button[title*="refresh"]',
  ];

  // Try to find and click the refresh button
  for (const selector of refreshButtonSelectors) {
    try {
      const button = document.querySelector(selector) as HTMLElement | null;
      if (button) {
        console.log(`Found Gmail refresh button with selector: ${selector}`);
        console.log('Button element:', button);
        console.log('Button classes:', button.className);
        
        // For Gmail's nested div structure, try clicking inner div first
        const innerDiv = button.querySelector('div.asa, div.asf, div.T-I-J3');
        if (innerDiv) {
          console.log('Found inner div, trying to click inner div first');
          const innerElement = innerDiv as HTMLElement;
          
          // Try multiple event types to trigger Gmail's refresh
          const events = [
            new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }),
            new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }),
            new MouseEvent('click', { bubbles: true, cancelable: true, view: window })
          ];
          
          for (const event of events) {
            innerElement.dispatchEvent(event);
          }
          
          if (innerElement.click) {
            innerElement.click();
          }
          
          console.log('Dispatched events to inner div');
          
          // Also try clicking the outer button
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        
        // Focus the button first (Gmail buttons often need focus)
        button.focus();
        await new Promise(resolve => setTimeout(resolve, 50));
        
        // Try multiple event types on the outer button
        const events = [
          new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }),
          new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }),
          new MouseEvent('click', { bubbles: true, cancelable: true, view: window })
        ];
        
        for (const event of events) {
          button.dispatchEvent(event);
        }
        
        // Also try the click method
        if (button.click) {
          button.click();
        }
        
        // Try keyboard event (Enter key) as Gmail might use keyboard navigation
        button.focus();
        const keyEvents = [
          new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, view: window }),
          new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, view: window })
        ];
        
        for (const event of keyEvents) {
          button.dispatchEvent(event);
        }
        
        console.log('Dispatched all events to refresh button');
        
        // Wait and check if refresh actually happened (with multiple checks)
        let refreshDetected = false;
        for (let checkAttempt = 0; checkAttempt < 5; checkAttempt++) {
          await new Promise(resolve => setTimeout(resolve, 800));
          
          const newUrl = window.location.href;
          const newEmailCount = getEmailCount();
          const urlChanged = newUrl !== currentUrl;
          // Check if email count changed (deleted emails should reduce count)
          const emailCountChanged = initialEmailCount >= 0 && newEmailCount !== initialEmailCount;
          
          // More strict check: email count should actually decrease (emails were deleted)
          // Or URL should have changed
          const actuallyRefreshed = (initialEmailCount >= 0 && newEmailCount >= 0 && newEmailCount < initialEmailCount) || urlChanged;
          
          if (actuallyRefreshed || (emailCountChanged && newEmailCount >= 0)) {
            console.log('✅ Gmail page refreshed successfully via button click');
            console.log(`Email count: ${initialEmailCount} -> ${newEmailCount}, URL changed: ${urlChanged}`);
            refreshDetected = true;
            break;
          }
        }
        
        if (refreshDetected) {
          return;
        }
        
        console.log('Button click did not trigger refresh, trying fallback methods...');
        // Continue to fallback methods below
      }
    } catch (error) {
      console.warn(`Failed to click button with selector ${selector}:`, error);
      continue;
    }
  }

  // If no refresh button found, try to find by searching for refresh-related elements
  console.log('Refresh button not found with standard selectors, trying alternative methods...');
  
  // Look for elements with refresh-related text or icons
  const allButtons = document.querySelectorAll('button, [role="button"], div[data-tooltip]');
  for (const button of allButtons) {
    const ariaLabel = button.getAttribute('aria-label') || '';
    const title = button.getAttribute('title') || '';
    const tooltip = button.getAttribute('data-tooltip') || '';
    const text = button.textContent || '';
    
    const searchText = `${ariaLabel} ${title} ${tooltip} ${text}`.toLowerCase();
    
    if (searchText.includes('refresh') || searchText.includes('reload')) {
      console.log('Found potential refresh button:', button);
      try {
        (button as HTMLElement).click();
        console.log('Clicked potential refresh button');
        await new Promise(resolve => setTimeout(resolve, 1500));
        return;
      } catch (error) {
        console.warn('Failed to click potential refresh button:', error);
      }
    }
  }

  console.warn('Could not find Gmail refresh button or button click failed. Trying smart fallback...');
  
  // Smart fallback: Choose the best refresh method based on current page state
  try {
    const urlParts = currentUrl.split('#');
    const isSearchPage = urlParts.length > 1 && urlParts[1].startsWith('search/');
    
    // Method 1: Try to trigger Gmail's internal refresh by dispatching a custom event
    // Some Gmail versions listen to custom events
    try {
      const refreshEvent = new CustomEvent('gmail-refresh', { bubbles: true, cancelable: true });
      document.dispatchEvent(refreshEvent);
      window.dispatchEvent(refreshEvent);
      await new Promise(resolve => setTimeout(resolve, 1000));
      const newEmailCount = getEmailCount();
      if (initialEmailCount >= 0 && newEmailCount !== initialEmailCount) {
        console.log('✅ Custom event refresh successful');
        return;
      }
    } catch (e) {
      console.log('Custom event method not available');
    }
    
    // Method 2: Try to find and trigger Gmail's internal refresh function
    // Gmail might expose refresh functions on window object
    try {
      const gmailWindow = window as any;
      if (gmailWindow.gmail && typeof gmailWindow.gmail.refresh === 'function') {
        console.log('Found Gmail refresh function, calling it...');
        gmailWindow.gmail.refresh();
        await new Promise(resolve => setTimeout(resolve, 2000));
        const newEmailCount = getEmailCount();
        if (initialEmailCount >= 0 && newEmailCount !== initialEmailCount && newEmailCount >= 0) {
          console.log('✅ Gmail refresh function successful');
          return;
        }
      }
    } catch (e) {
      console.log('Gmail refresh function not available');
    }
    
    if (isSearchPage) {
      // Method 3: Force Gmail to refresh by triggering a search refresh
      console.log('On search page, forcing search refresh...');
      const searchPart = urlParts[1];
      
      // Try multiple hash manipulation strategies
      // Strategy 1: Quick hash toggle
      const originalHash = window.location.hash;
      window.location.hash = '';
      await new Promise(resolve => setTimeout(resolve, 200));
      window.location.hash = originalHash;
      await new Promise(resolve => setTimeout(resolve, 1000));
      
      let refreshDetected = false;
      const newEmailCount1 = getEmailCount();
      if (initialEmailCount >= 0 && newEmailCount1 !== initialEmailCount) {
        console.log('✅ Hash toggle refresh successful');
        refreshDetected = true;
      }
      
      if (!refreshDetected) {
        // Strategy 2: Navigate to inbox then back
        window.location.hash = '#inbox';
        await new Promise(resolve => setTimeout(resolve, 800));
        window.location.hash = searchPart;
        console.log('Triggered hash navigation to refresh search');
        
        // Wait and check if it worked (with multiple checks)
        for (let checkAttempt = 0; checkAttempt < 4; checkAttempt++) {
          await new Promise(resolve => setTimeout(resolve, 800));
          const newEmailCount = getEmailCount();
          if (initialEmailCount >= 0 && newEmailCount !== initialEmailCount && newEmailCount >= 0) {
            console.log('✅ Hash navigation refresh successful');
            refreshDetected = true;
            break;
          }
        }
      }
      
      if (refreshDetected) {
        return;
      }
      
      // If hash reload didn't work, try Method 5
      console.log('Hash reload did not refresh emails, trying URL reload...');
    }
    
    // Method 4: Try to manually trigger Gmail's list update by dispatching popstate event
    // Gmail listens to popstate for navigation changes
    try {
      console.log('Trying popstate event to trigger refresh...');
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      await new Promise(resolve => setTimeout(resolve, 1500));
      const newEmailCount = getEmailCount();
      if (initialEmailCount >= 0 && newEmailCount !== initialEmailCount && newEmailCount >= 0) {
        console.log('✅ Popstate event refresh successful');
        return;
      }
    } catch (e) {
      console.log('Popstate event method failed:', e);
    }
    
    // Method 5: Use history.replaceState to update URL without page reload
    if (currentHash) {
      console.log('Updating URL hash without page reload...');
      const baseUrl = currentUrl.split('#')[0];
      // Use history.replaceState to update URL without triggering reload
      window.history.replaceState(null, '', baseUrl + currentHash);
      // Manually trigger hashchange event so Gmail detects the change
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      console.log('Updated URL hash and triggered hashchange event');
      
      // Wait and check if Gmail refreshed
      let refreshDetected = false;
      for (let checkAttempt = 0; checkAttempt < 4; checkAttempt++) {
        await new Promise(resolve => setTimeout(resolve, 800));
        const newEmailCount = getEmailCount();
        if (initialEmailCount >= 0 && newEmailCount !== initialEmailCount && newEmailCount >= 0) {
          console.log('✅ History replaceState refresh successful');
          refreshDetected = true;
          break;
        }
      }
      
      if (refreshDetected) {
        return;
      }
      
      console.log('History replaceState did not trigger refresh, continuing...');
    }
    
    // Method 6: Try to find and click refresh button one more time with different approach
    console.log('Trying alternative refresh button approach...');
    const refreshButtons = document.querySelectorAll('[role="button"][aria-label*="Refresh"], [role="button"][data-tooltip*="Refresh"], [role="button"][aria-label*="重新整理"], [role="button"][data-tooltip*="重新整理"]');
    for (const btn of refreshButtons) {
      try {
        // Try using native click with proper event sequence
        const btnElement = btn as HTMLElement;
        btnElement.focus();
        await new Promise(resolve => setTimeout(resolve, 100));
        
        // Try multiple click methods
        btnElement.click();
        if (btnElement.onclick) {
          (btnElement.onclick as any)(new MouseEvent('click'));
        }
        await new Promise(resolve => setTimeout(resolve, 2000));
        console.log('Alternative refresh button click attempted');
        return;
      } catch (e) {
        console.warn('Alternative refresh button click failed:', e);
      }
    }
    
    // Method 7: Full page reload (last resort)
    // This will reload everything but extension state (storage) is preserved
    console.log('⚠️ Using full page reload as last resort...');
    console.log('Note: Extension state (storage, settings) will be preserved');
    // Give user a moment to see the message
    await new Promise(resolve => setTimeout(resolve, 500));
    window.location.reload();
    
  } catch (error) {
    console.error('All refresh methods failed:', error);
    console.warn('Gmail page may not refresh automatically. Please manually refresh the page.');
  }
};

const SubscriptionsPanel: React.FC = () => {
  const [subscriptions, setSubscriptions] = useState<SubscriptionItem[]>([]);
  const [checkedList, setCheckedList] = useState<boolean[]>([]);
  const [loading, setLoading] = useState(false);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>();
  const [currentBatchRange, setCurrentBatchRange] = useState<string>('1-200');
  const [hasMore, setHasMore] = useState(true);
  const [processingProgress, setProcessingProgress] = useState<{ processed: number; total: number } | null>(null);

  // Load initial subscription list
  useEffect(() => {
    loadSubscriptionList();
  }, []);

  const loadSubscriptionList = async (pageToken?: string, isLoadMore: boolean = false) => {
    setLoading(true);
    try {
      // Search emails with unsubscribe links
      // Try multiple search strategies to find subscription emails
      let searchResult = await gmailApi.searchEmails({
        q: 'has:list-unsubscribe',
        maxResults: BATCH_SIZE,
        pageToken
      });

      // If no results, try searching in promotions category
      if (searchResult.success && (!searchResult.data?.messages || searchResult.data.messages.length === 0)) {
        console.log('No results with has:list-unsubscribe, trying category:promotions');
        searchResult = await gmailApi.searchEmails({
          q: 'category:promotions',
          maxResults: BATCH_SIZE,
          pageToken
        });
      }

      // If still no results, try broader search
      if (searchResult.success && (!searchResult.data?.messages || searchResult.data.messages.length === 0)) {
        console.log('No results with category:promotions, trying broader search');
        searchResult = await gmailApi.searchEmails({
          q: 'in:anywhere',
          maxResults: BATCH_SIZE,
          pageToken
        });
      }

      if (!searchResult.success) {
        const error = searchResult.error;
        const errorMessage = error?.message || 'Unknown error occurred';
        const errorCode = error?.code || 'N/A';
        const errorStatus = error?.status || 'UNKNOWN';
        
        console.error('Failed to search emails:', {
          error: error,
          message: errorMessage,
          code: errorCode,
          status: errorStatus,
          fullResult: searchResult
        });
        
        // Show user-friendly error message
        if (errorCode === 401) {
          alert('Please log in first to load subscriptions.');
        } else {
          alert(`Failed to load subscriptions: ${errorMessage} (Code: ${errorCode})`);
        }
        
        setLoading(false);
        return;
      }

      if (!searchResult.data?.messages || searchResult.data.messages.length === 0) {
        console.warn('Search succeeded but no messages found');
        console.log('Search result:', {
          resultSizeEstimate: searchResult.data?.resultSizeEstimate,
          nextPageToken: searchResult.data?.nextPageToken,
          messages: searchResult.data?.messages
        });
        setLoading(false);
        return;
      }

      console.log(`Found ${searchResult.data.messages.length} messages, processing...`);

      const messageIds = searchResult.data.messages.map(msg => msg.id);
      setNextPageToken(searchResult.data.nextPageToken);
      setHasMore(!!searchResult.data.nextPageToken);

      // Update batch range display
      if (isLoadMore) {
        const currentCount = subscriptions.reduce((sum, item) => sum + item.messageIds.length, 0);
        const start = currentCount + 1;
        const end = currentCount + messageIds.length;
        setCurrentBatchRange(`${start}-${end}`);
      } else {
        const totalCount = messageIds.length;
        setCurrentBatchRange(`1-${totalCount}`);
      }

      // Process emails in smaller batches with incremental updates
      setProcessingProgress({ processed: 0, total: messageIds.length });
      
      const allProcessedEmails: ProcessedEmail[] = [];
      const allGroupedByEmail = new Map<string, {
        brand: string;
        email: string;
        domain: string;
        messageIds: string[];
        unsubscribeLink?: string;
      }>();

      // Process emails in batches
      for (let i = 0; i < messageIds.length; i += EMAIL_BATCH_SIZE) {
        const batch = messageIds.slice(i, i + EMAIL_BATCH_SIZE);
        
        // Get email details for this batch
        const emailsResult = await gmailApi.getEmailBatch(batch, {
          batchSize: EMAIL_BATCH_SIZE,
          concurrency: EMAIL_CONCURRENCY
        });

        if (!emailsResult.success || !emailsResult.data) {
          console.error(`Failed to get email details for batch ${i / EMAIL_BATCH_SIZE + 1}:`, emailsResult.error);
          continue;
        }

        // Process emails in this batch
        const processedEmails = await Promise.all(
          emailsResult.data.map(async (email) => {
            try {
              return await gmailApi.processRawEmail(email);
            } catch (error) {
              console.error('Failed to process email:', error);
              return null;
            }
          })
        );

        const validEmails = processedEmails.filter(
          (email): email is ProcessedEmail => email !== null && email.hasUnsubscribe
        );

        allProcessedEmails.push(...validEmails);

        // Group by sender email for this batch
        validEmails.forEach(email => {
          const existing = allGroupedByEmail.get(email.fromEmail);
          if (existing) {
            existing.messageIds.push(email.id);
          } else {
            allGroupedByEmail.set(email.fromEmail, {
              brand: email.from,
              email: email.fromEmail,
              domain: email.fromDomain,
              messageIds: [email.id],
              unsubscribeLink: email.unsubscribeLink
            });
          }
        });

        // Update progress
        const processed = Math.min(i + EMAIL_BATCH_SIZE, messageIds.length);
        setProcessingProgress({ processed, total: messageIds.length });

        // Update UI incrementally with current grouped results (before filtering unsubscribed)
        // This allows users to see results as they come in, filtering happens at the end
        const currentSubscriptions: SubscriptionItem[] = Array.from(allGroupedByEmail.values()).map(item => ({
          ...item,
          logoUrl: chrome.runtime.getURL('icons/K.png')
        }));

        // Merge with existing subscriptions
        const mergedMap = new Map<string, SubscriptionItem>();
        
        if (isLoadMore) {
          subscriptions.forEach(item => {
            mergedMap.set(item.email, { ...item });
          });
        }

        currentSubscriptions.forEach(newItem => {
          const existing = mergedMap.get(newItem.email);
          if (existing) {
            // Merge messageIds, avoiding duplicates
            const existingIds = new Set(existing.messageIds);
            newItem.messageIds.forEach(id => {
              if (!existingIds.has(id)) {
                existing.messageIds.push(id);
              }
            });
          } else {
            mergedMap.set(newItem.email, newItem);
          }
        });

        const merged = Array.from(mergedMap.values());
        merged.sort((a, b) => b.messageIds.length - a.messageIds.length);
        
        // Update UI with current results (temporary, will filter unsubscribed at the end)
        setSubscriptions(merged);
        setCheckedList(Array(merged.length).fill(false));

        // Add delay between batches to avoid rate limiting
        if (i + EMAIL_BATCH_SIZE < messageIds.length) {
          await new Promise(resolve => setTimeout(resolve, BATCH_DELAY_MS));
        }
      }

      console.log(`Processed ${allProcessedEmails.length} emails with unsubscribe links`);
      console.log(`Found ${allGroupedByEmail.size} unique subscription addresses`);

      // Final update - filter out unsubscribed addresses one more time
      const finalSubscriptions: SubscriptionItem[] = [];
      for (const item of allGroupedByEmail.values()) {
        const isUnsubscribed = await subscriptionManager.isUnsubscribed(item.email);
        if (!isUnsubscribed) {
          finalSubscriptions.push({
            ...item,
            logoUrl: chrome.runtime.getURL('icons/K.png')
          });
        }
      }

      // Final merge and sort
      if (isLoadMore) {
        const mergedMap = new Map<string, SubscriptionItem>();
        subscriptions.forEach(item => {
          mergedMap.set(item.email, { ...item });
        });
        finalSubscriptions.forEach(newItem => {
          const existing = mergedMap.get(newItem.email);
          if (existing) {
            existing.messageIds.push(...newItem.messageIds);
          } else {
            mergedMap.set(newItem.email, newItem);
          }
        });
        const merged = Array.from(mergedMap.values());
        merged.sort((a, b) => b.messageIds.length - a.messageIds.length);
        setSubscriptions(merged);
        setCheckedList(Array(merged.length).fill(false));
      } else {
        finalSubscriptions.sort((a, b) => b.messageIds.length - a.messageIds.length);
        setSubscriptions(finalSubscriptions);
        setCheckedList(Array(finalSubscriptions.length).fill(false));
      }

      setProcessingProgress(null);

    } catch (error) {
      console.error('Error loading subscription list:', error);
    } finally {
      setLoading(false);
    }
  };
    
    const toggle = (index: number) => {
        const updated = [...checkedList];
        updated[index] = !updated[index];
        setCheckedList(updated);

        // Trigger Gmail Filter for selected addresses (without page reload)
        const selectedAddresses = subscriptions
          .filter((_, i) => updated[i])
          .map(item => item.email);

        if (selectedAddresses.length === 1) {
          // Use history.replaceState to update hash without reload
          const newHash = `#search/from%3A${encodeURIComponent(selectedAddresses[0])}`;
          window.history.replaceState(null, '', newHash);
          // Trigger hashchange event for Gmail to detect the change
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } else if (selectedAddresses.length > 1) {
          const query = selectedAddresses.map(email => `from:${email}`).join(' OR ');
          const newHash = `#search/${encodeURIComponent(query)}`;
          window.history.replaceState(null, '', newHash);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        } else {
          // No selection, restore to inbox or default view
          if (window.location.hash.startsWith('#search/')) {
            window.history.replaceState(null, '', '#inbox');
            window.dispatchEvent(new HashChangeEvent('hashchange'));
          }
        }
  };

  // Function 1: Auto-click Gmail unsubscribe button in email
  const clickGmailUnsubscribeButton = async (): Promise<boolean> => {
    // Wait a bit for Gmail page to load
    await new Promise(resolve => setTimeout(resolve, 500));

    // Possible selectors for Gmail unsubscribe button
    const unsubscribeButtonSelectors = [
      'button[aria-label*="Unsubscribe"]',
      'button[aria-label*="unsubscribe"]',
      'button[aria-label*="取消訂閱"]',
      'div[role="button"][aria-label*="Unsubscribe"]',
      'div[role="button"][aria-label*="unsubscribe"]',
      'div[role="button"][aria-label*="取消訂閱"]',
      'a[href*="unsubscribe"]',
      'a[href*="optout"]',
      // Gmail specific selectors (will be updated once we have actual HTML)
      'div[data-tooltip*="Unsubscribe"]',
      'div[data-tooltip*="unsubscribe"]',
    ];

    // Try to find and click the unsubscribe button
    for (const selector of unsubscribeButtonSelectors) {
      try {
        const button = document.querySelector(selector) as HTMLElement | null;
        if (button) {
          console.log(`Found Gmail unsubscribe button with selector: ${selector}`);
          
          // Try multiple click methods
          const events = [
            new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }),
            new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }),
            new MouseEvent('click', { bubbles: true, cancelable: true, view: window })
          ];
          
          for (const event of events) {
            button.dispatchEvent(event);
          }
          
          if (button.click) {
            button.click();
          }
          
          console.log('Clicked Gmail unsubscribe button');
          
          // Wait to see if unsubscribe was successful
          await new Promise(resolve => setTimeout(resolve, 1000));
          return true;
        }
      } catch (error) {
        console.warn(`Failed to click button with selector ${selector}:`, error);
        continue;
      }
    }

    // If no button found, try searching for unsubscribe-related elements
    console.log('Unsubscribe button not found with standard selectors, trying alternative methods...');
    
    const allButtons = document.querySelectorAll('button, [role="button"], a[href]');
    for (const button of allButtons) {
      const ariaLabel = button.getAttribute('aria-label') || '';
      const title = button.getAttribute('title') || '';
      const href = button.getAttribute('href') || '';
      const text = button.textContent || '';
      
      const searchText = `${ariaLabel} ${title} ${href} ${text}`.toLowerCase();
      
      if (searchText.includes('unsubscribe') || searchText.includes('optout') || searchText.includes('取消訂閱')) {
        console.log('Found potential unsubscribe button:', button);
        try {
          (button as HTMLElement).click();
          console.log('Clicked potential unsubscribe button');
          await new Promise(resolve => setTimeout(resolve, 1000));
          return true;
        } catch (error) {
          console.warn('Failed to click potential unsubscribe button:', error);
        }
      }
    }

    console.warn('Could not find Gmail unsubscribe button');
    return false;
  };

  const handleUnsubscribe = async () => {
    const selectedAddresses = subscriptions.filter((_, index) => checkedList[index]);

    if (selectedAddresses.length === 0) {
      alert('Please select at least one address');
      return;
    }

    // Function 1: Try to auto-click Gmail unsubscribe button
    // Note: This requires the user to be on the email list page (which is triggered by checkbox click)
    const unsubscribeButtonClicked = await clickGmailUnsubscribeButton();
    
    if (!unsubscribeButtonClicked) {
      console.log('Could not auto-click Gmail unsubscribe button. User may need to manually click it.');
      // Continue with marking as unsubscribed anyway
    }

    const unsubscribedAddresses: SubscriptionItem[] = [];

    for (const item of selectedAddresses) {
      // Check if already unsubscribed
      const isUnsubscribed = await subscriptionManager.isUnsubscribed(item.email);
      if (isUnsubscribed) {
        console.log(`${item.email} is already unsubscribed, skipping`);
        continue;
      }

      // Mark as unsubscribed
      const success = await subscriptionManager.markAsUnsubscribed(
        item.email,
        item.domain,
        item.unsubscribeLink
      );

      if (success) {
        unsubscribedAddresses.push(item);
      }
    }

    // Remove from UI list
    const remaining = subscriptions.filter((_, index) => !checkedList[index]);
    setSubscriptions(remaining);
    setCheckedList(Array(remaining.length).fill(false));

    // Function 2: Ask if user wants to delete emails after unsubscribe
    if (unsubscribedAddresses.length > 0) {
      const addressList = unsubscribedAddresses.map(item => item.email).join('\n- ');
      const deleteConfirm = `Successfully unsubscribed from ${unsubscribedAddresses.length} address(es):\n\n- ${addressList}\n\nDo you want to delete all emails from these addresses?`;
      
      if (confirm(deleteConfirm)) {
        // Use the same logic as handleDelete but for unsubscribed addresses
        await deleteEmailsForAddresses(unsubscribedAddresses);
      }
    }
  };

  // Helper function to delete emails for specific addresses
  const deleteEmailsForAddresses = async (addresses: SubscriptionItem[]) => {
    setLoading(true);
    try {
      // Search for all emails from selected addresses
      const allMessageIds: string[] = [];
      
      for (const address of addresses) {
        console.log(`Searching all emails from ${address.email}...`);
        
        // Search all emails from this address
        let pageToken: string | undefined;
        let hasMore = true;
        
        while (hasMore) {
          const searchResult = await gmailApi.searchEmails({
            q: `from:${address.email}`,
            maxResults: 500,
            pageToken
          });

          if (!searchResult.success || !searchResult.data?.messages) {
            console.error(`Failed to search emails from ${address.email}:`, searchResult.error);
            break;
          }

          const messageIds = searchResult.data.messages.map(msg => msg.id);
          allMessageIds.push(...messageIds);

          pageToken = searchResult.data.nextPageToken;
          hasMore = !!pageToken;
        }

        console.log(`Found ${allMessageIds.length} total emails from ${address.email}`);
      }

      // Remove duplicates
      const uniqueMessageIds = Array.from(new Set(allMessageIds));
      const totalCount = uniqueMessageIds.length;

      if (totalCount === 0) {
        alert('No emails found to delete');
        setLoading(false);
        return;
      }

      // Batch delete (max 1000 per batch)
      const batches: string[][] = [];
      for (let i = 0; i < uniqueMessageIds.length; i += BATCH_DELETE_SIZE) {
        batches.push(uniqueMessageIds.slice(i, i + BATCH_DELETE_SIZE));
      }

      console.log(`Deleting ${uniqueMessageIds.length} emails in ${batches.length} batch(es)...`);

      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        console.log(`Deleting batch ${i + 1}/${batches.length} (${batch.length} emails)...`);
        
        const result = await gmailApi.deleteEmails(batch);
        if (!result.success) {
          console.error('Failed to delete emails:', result.error);
          alert(`Failed to delete some emails: ${result.error?.message || 'Unknown error'}`);
          break;
        }
      }

      // Remove from UI list
      const remaining = subscriptions.filter(item => 
        !addresses.some(addr => addr.email === item.email)
      );
      setSubscriptions(remaining);
      setCheckedList(Array(remaining.length).fill(false));

      alert(`Successfully deleted ${totalCount} email(s) from ${addresses.length} address(es)`);

      // Refresh Gmail page
      await refreshGmailPage();
    } catch (error) {
      console.error('Error deleting emails:', error);
      alert('Failed to delete emails: ' + (error instanceof Error ? error.message : 'Unknown error'));
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    const selectedAddresses = subscriptions.filter((_, index) => checkedList[index]);

    if (selectedAddresses.length === 0) {
      alert('Please select at least one address');
      return;
    }

    // Get loaded messageIds count for reference
    const loadedMessageIds = selectedAddresses.flatMap(item => item.messageIds);
    const loadedCount = loadedMessageIds.length;

    setLoading(true);
    try {
      // Search for all emails from selected addresses
      const allMessageIds: string[] = [];
      
      for (const address of selectedAddresses) {
        console.log(`Searching all emails from ${address.email}...`);
        
        // Search all emails from this address
        let pageToken: string | undefined;
        let hasMore = true;
        
        while (hasMore) {
          const searchResult = await gmailApi.searchEmails({
            q: `from:${address.email}`,
            maxResults: 500,
            pageToken
          });

          if (!searchResult.success || !searchResult.data?.messages) {
            console.error(`Failed to search emails from ${address.email}:`, searchResult.error);
            break;
          }

          const messageIds = searchResult.data.messages.map(msg => msg.id);
          allMessageIds.push(...messageIds);

          pageToken = searchResult.data.nextPageToken;
          hasMore = !!pageToken;
        }

        console.log(`Found ${allMessageIds.length} total emails from ${address.email}`);
      }

      // Remove duplicates
      const uniqueMessageIds = Array.from(new Set(allMessageIds));
      const totalCount = uniqueMessageIds.length;

      // Confirm deletion with detailed information
      const confirmMessage = `Are you sure you want to delete ${selectedAddresses.length} address(es)?\n\n` +
        `Currently loaded: ${loadedCount} email(s)\n` +
        `Total emails to delete: ${totalCount} email(s)\n\n` +
        `This will search and delete ALL emails from these addresses (may take some time).`;
      
      if (!confirm(confirmMessage)) {
        setLoading(false);
        return;
      }

      // Function 3: Check if addresses are unsubscribed, ask to unsubscribe if not
      const unsubscribedAddresses: SubscriptionItem[] = [];
      const notUnsubscribedAddresses: SubscriptionItem[] = [];

      for (const address of selectedAddresses) {
        const isUnsubscribed = await subscriptionManager.isUnsubscribed(address.email);
        if (isUnsubscribed) {
          unsubscribedAddresses.push(address);
        } else {
          notUnsubscribedAddresses.push(address);
        }
      }

      // If there are addresses not unsubscribed, ask if user wants to unsubscribe
      if (notUnsubscribedAddresses.length > 0) {
        const addressList = notUnsubscribedAddresses.map(item => item.email).join('\n- ');
        const unsubscribeConfirm = `The following ${notUnsubscribedAddresses.length} address(es) are not unsubscribed:\n\n- ${addressList}\n\nDo you want to unsubscribe from these addresses before deleting?`;
        
        if (confirm(unsubscribeConfirm)) {
          // Unsubscribe from these addresses
          for (const address of notUnsubscribedAddresses) {
            await subscriptionManager.markAsUnsubscribed(
              address.email,
              address.domain,
              address.unsubscribeLink
            );
          }
          console.log(`Unsubscribed from ${notUnsubscribedAddresses.length} address(es) before deletion`);
        }
      }

      if (totalCount === 0) {
        alert('No emails found to delete');
        setLoading(false);
        return;
      }

      // Batch delete (max 1000 per batch)
      const batches: string[][] = [];
      for (let i = 0; i < uniqueMessageIds.length; i += BATCH_DELETE_SIZE) {
        batches.push(uniqueMessageIds.slice(i, i + BATCH_DELETE_SIZE));
      }

      console.log(`Deleting ${uniqueMessageIds.length} emails in ${batches.length} batch(es)...`);

      let hasError = false;
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        console.log(`Deleting batch ${i + 1}/${batches.length} (${batch.length} emails)...`);
        
        const result = await gmailApi.deleteEmails(batch);
        if (!result.success && result.error) {
          console.error('Failed to delete emails:', result.error);
          alert(`Failed to delete some emails: ${result.error?.message || 'Unknown error'}`);
          hasError = true;
          break;
        }
        // If result.success is false but no error, it might be an empty response (which is OK)
        if (!result.success && !result.error) {
          console.log('Delete operation completed (empty response, treated as success)');
        }
      }
      
      if (hasError) {
        return;
      }

      // Remove from UI list
      const remaining = subscriptions.filter((_, index) => !checkedList[index]);
      setSubscriptions(remaining);
      setCheckedList(Array(remaining.length).fill(false));

      alert(`Successfully deleted ${totalCount} email(s) from ${selectedAddresses.length} address(es)`);

      // Refresh Gmail page
      await refreshGmailPage();
    } catch (error) {
      console.error('Error deleting emails:', error);
      alert('Failed to delete emails: ' + (error instanceof Error ? error.message : 'Unknown error'));
    } finally {
      setLoading(false);
    }
  };

  const handleLoadMore = () => {
    if (!nextPageToken || !hasMore) {
      return;
    }
    loadSubscriptionList(nextPageToken, true);
    };

  return (
    <div className="subscriptions-tab">
      {loading && subscriptions.length === 0 && (
        <div style={{ padding: '20px', textAlign: 'center' }}>
          <div>Loading subscriptions...</div>
          {processingProgress && (
            <div style={{ marginTop: '10px', fontSize: '12px', color: '#666' }}>
              Processing {processingProgress.processed} / {processingProgress.total} emails
            </div>
          )}
        </div>
      )}

      {processingProgress && subscriptions.length > 0 && (
        <div style={{ padding: '12px', textAlign: 'center', fontSize: '12px', color: '#666', background: '#f5f5f5', borderRadius: '8px', marginBottom: '8px' }}>
          Processing {processingProgress.processed} / {processingProgress.total} emails...
        </div>
      )}

      {subscriptions.length > 0 && (
        <div style={{ padding: '0', margin: '0 0 8px 0', fontSize: '13px', fontWeight: 500, color: '#666' }}>
          Total: {subscriptions.reduce((sum, item) => sum + item.messageIds.length, 0)} emails from {subscriptions.length} subscription(s)
      </div>
      )}

      <div className="subscription-list-scrollable">
        {subscriptions.map((item, index) => (
            <SubscriptionItem
            key={`${item.email}-${index}`}
            brand={item.brand}
            email={item.email}
            logoUrl={item.logoUrl}
            checked={checkedList[index]}
            onToggle={() => toggle(index)}
            index={index}
            count={item.messageIds.length}
            />
        ))}
      </div>

      {hasMore && (
        <div style={{ padding: '12px 0', textAlign: 'center', marginTop: '8px' }}>
          <button
            onClick={handleLoadMore}
            disabled={loading}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#666',
              cursor: loading ? 'not-allowed' : 'pointer',
              textDecoration: 'underline',
              fontSize: '13px',
              padding: '4px 8px'
            }}
          >
            Load More ({currentBatchRange})
          </button>
        </div>
      )}

      <div className="action-buttons">
        <button
          className="unsubscribe-btn"
          onClick={handleUnsubscribe}
          disabled={loading || checkedList.every(checked => !checked)}
        >
          Unsubscribe
        </button>
        <button
          className="delete-btn"
          onClick={handleDelete}
          disabled={loading || checkedList.every(checked => !checked)}
        >
          Delete
        </button>
      </div>
    </div>
  );
};

export default SubscriptionsPanel;

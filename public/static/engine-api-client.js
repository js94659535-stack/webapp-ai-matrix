/* engine-api-client.js (FIXED: text field bug)
 * Purpose:
 * - Provide a stable global API: window.callEngineAPI(text, options)
 * - Ensures text is always included in the request payload
 * - Used by summary-pipeline.js
 */
(() => {
  console.log('[EngineAPIClient V3] 로드 시작');

  /**
   * callEngineAPI(text, options)
   * @param {string} text - Required input text
   * @param {object} options - { userId, level, viewType, signal, endpoint }
   * @returns {Promise<object>} - Response JSON
   */
  async function callEngineAPI(text, options = {}) {
    const {
      userId = 'anonymous',
      level = 'standard',
      viewType = 'narrative',
      signal = null,
      endpoint = '/api/matrix',
    } = options;

    // Validate text
    if (!text || typeof text !== 'string') {
      throw new Error('callEngineAPI: text parameter is required and must be a string');
    }

    // ✅ Build request body with guaranteed text field
    const requestBody = {
      text: text,
      userId: userId,
      level: level,
      viewType: viewType,
    };

    console.log('[EngineAPIClient] Calling:', endpoint, 'with payload:', {
      text: text.substring(0, 50) + '...',
      userId,
      level,
      viewType,
    });

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: signal,
    });

    let json = null;
    try {
      json = await response.json();
    } catch (err) {
      console.error('[EngineAPIClient] JSON parse error:', err);
      throw new Error(`Failed to parse response: ${err.message}`);
    }

    if (!response.ok) {
      const errorMessage =
        (json && (json.message || json.error?.message)) ||
        `HTTP ${response.status}`;
      const error = new Error(errorMessage);
      error.status = response.status;
      error.data = json;
      throw error;
    }

    console.log('[EngineAPIClient] ✅ Response received:', {
      ok: json.ok,
      cached: json.cached,
      mock: json.mock,
    });

    return json;
  }

  // ✅ Export as global function
  window.callEngineAPI = callEngineAPI;

  // Optional: keep named client for compatibility
  window.EngineAPIClient = window.EngineAPIClient || { callEngineAPI };
  window.engineApiClient = window.engineApiClient || window.EngineAPIClient;

  console.log('[EngineAPIClient V3] 로드 완료');
  console.log('[EngineAPIClient V3] ✅ window.callEngineAPI(text, options) ready');
})();

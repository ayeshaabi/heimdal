// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC20 { function transfer(address to, uint256 amt) external returns (bool); }

/// @title ShieldVault - rules layer for an AI agent's spending (Plan B: the backend gateway signs the real payment).
/// Roles: owner (sets policy, can loosen), guardian (kill-switch, can only tighten), gateway (backend; asks "is this OK?").
/// Tightening (freeze, lower cap, remove seller, block seller) is always allowed to owner+guardian; loosening is owner-only.
contract ShieldVault {
    // Reason codes returned to the gateway. The agent only ever sees generic declined/approved; the backend maps codes.
    enum Reason { OK, FROZEN, ZERO_AMOUNT, UNKNOWN_SELLER, SELLER_BLOCKED, OVER_DAILY_CAP }

    struct Seller { bool approved; uint8 strikes; string label; }

    address public constant USDC = 0x5425890298aed601595a70AB815c96711a31Bc65; // Fuji USDC
    uint8 public constant MAX_STRIKES = 3;

    address public owner;
    address public guardian;
    address public gateway;
    bool public frozen;

    uint256 public dailyCap;      // max spend per 24h window, in USDC units (6 decimals)
    uint256 public windowStart;   // start of current 24h window
    uint256 public spentInWindow;

    mapping(address => Seller) public sellers;

    event Decision(address indexed seller, uint256 amount, bool allowed, Reason reason);
    event SellerAdded(address indexed seller, string label);
    event SellerRemoved(address indexed seller);
    event StrikeAdded(address indexed seller, uint8 strikes);
    event StrikesCleared(address indexed seller);
    event CapChanged(uint256 oldCap, uint256 newCap);
    event Frozen(address indexed by);
    event Unfrozen(address indexed by);
    event GatewayChanged(address gateway);

    modifier onlyOwner() { require(msg.sender == owner, "owner"); _; }
    modifier onlyGuardian() { require(msg.sender == guardian, "guardian"); _; }
    modifier ownerOrGuardian() { require(msg.sender == owner || msg.sender == guardian, "auth"); _; }
    modifier onlyGateway() { require(msg.sender == gateway, "gateway"); _; }

    /// @param guardian_ address that can freeze/unfreeze (use a second wallet)
    /// @param dailyCap_ daily limit in USDC units, e.g. 5000000 = 5 USDC
    constructor(address guardian_, uint256 dailyCap_) {
        require(guardian_ != address(0), "guardian");
        owner = msg.sender;
        guardian = guardian_;
        dailyCap = dailyCap_;
        windowStart = block.timestamp;
    }

    // ---------- Gateway ----------

    /// Pure check, no state change. Use for dry runs.
    function previewPayment(address seller, uint256 amount) public view returns (bool, Reason) {
        if (frozen) return (false, Reason.FROZEN);
        if (amount == 0) return (false, Reason.ZERO_AMOUNT);
        Seller memory s = sellers[seller];
        if (!s.approved) return (false, Reason.UNKNOWN_SELLER);
        if (s.strikes >= MAX_STRIKES) return (false, Reason.SELLER_BLOCKED);
        uint256 spent = block.timestamp >= windowStart + 1 days ? 0 : spentInWindow;
        if (spent + amount > dailyCap) return (false, Reason.OVER_DAILY_CAP);
        return (true, Reason.OK);
    }

    /// Gateway calls this before signing a payment. If allowed, the spend is recorded. Always emits an audit event.
    function checkPayment(address seller, uint256 amount) external onlyGateway returns (bool allowed, Reason reason) {
        (allowed, reason) = previewPayment(seller, amount);
        if (allowed) {
            if (block.timestamp >= windowStart + 1 days) { windowStart = block.timestamp; spentInWindow = 0; }
            spentInWindow += amount;
        }
        emit Decision(seller, amount, allowed, reason);
    }

    /// Gateway (or owner/guardian) reports a seller fault (non-delivery, bad quote). 3 strikes blocks THAT seller only.
    function addStrike(address seller) external {
        require(msg.sender == gateway || msg.sender == owner || msg.sender == guardian, "auth");
        Seller storage s = sellers[seller];
        require(s.approved && s.strikes < MAX_STRIKES, "n/a");
        s.strikes++;
        emit StrikeAdded(seller, s.strikes);
    }

    // ---------- Tightening (owner or guardian, instant) ----------

    function freeze() external ownerOrGuardian { frozen = true; emit Frozen(msg.sender); }

    function removeSeller(address seller) external ownerOrGuardian {
        delete sellers[seller];
        emit SellerRemoved(seller);
    }

    function lowerCap(uint256 newCap) external ownerOrGuardian {
        require(newCap < dailyCap, "not lower");
        emit CapChanged(dailyCap, newCap);
        dailyCap = newCap;
    }

    // ---------- Loosening (owner only; unfreeze is guardian only) ----------

    function unfreeze() external onlyGuardian { frozen = false; emit Unfrozen(msg.sender); }

    /// Label is stored on-chain so a swapped payout address is visible (label must match what the owner approved).
    function addSeller(address seller, string calldata label) external onlyOwner {
        require(seller != address(0) && bytes(label).length > 0, "bad input");
        sellers[seller] = Seller(true, 0, label);
        emit SellerAdded(seller, label);
    }

    function raiseCap(uint256 newCap) external onlyOwner {
        require(newCap > dailyCap, "not higher");
        emit CapChanged(dailyCap, newCap);
        dailyCap = newCap;
    }

    function clearStrikes(address seller) external onlyOwner {
        sellers[seller].strikes = 0;
        emit StrikesCleared(seller);
    }

    function setGateway(address g) external onlyOwner { gateway = g; emit GatewayChanged(g); }

    // ---------- Funds ----------

    /// Owner withdraws only while not frozen; if frozen the guardian can rescue funds to the owner.
    function withdraw(uint256 amount) external {
        if (frozen) require(msg.sender == guardian, "frozen: guardian");
        else require(msg.sender == owner, "owner");
        require(IERC20(USDC).transfer(owner, amount), "transfer");
    }
}

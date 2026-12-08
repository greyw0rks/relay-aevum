// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

contract RelayTreasury {
    IERC20 public immutable token;
    address public immutable owner;
    bool public paused;
    uint256 private entered;

    struct Session {
        uint128 perPayment;
        uint128 dailyLimit;
        uint128 totalLimit;
        uint128 totalSpent;
        uint64 expiresAt;
        bool revoked;
    }

    mapping(address => Session) public sessions;
    mapping(address => mapping(address => bool)) public providerAllowed;
    mapping(address => mapping(uint256 => uint128)) public dailySpent;
    mapping(bytes32 => bool) public paid;

    event SessionAuthorized(address indexed operator, uint64 expiresAt, uint128 perPayment, uint128 dailyLimit, uint128 totalLimit);
    event SessionRevoked(address indexed operator);
    event ProviderPermission(address indexed operator, address indexed provider, bool allowed);
    event EmergencyPaused(bool paused);
    event Deposited(address indexed sender, uint256 amount);
    event Withdrawn(address indexed receiver, uint256 amount);
    event PaymentSettled(bytes32 indexed requestId, address indexed operator, address indexed provider, uint256 amount);

    error Unauthorized();
    error InvalidConfiguration();
    error SessionInactive();
    error ProviderDenied();
    error LimitExceeded();
    error AlreadyPaid();
    error TransferFailed();

    constructor(address stablecoin) {
        if (stablecoin.code.length == 0) revert InvalidConfiguration();
        token = IERC20(stablecoin);
        owner = msg.sender;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier nonReentrant() {
        if (entered != 0) revert Unauthorized();
        entered = 1;
        _;
        entered = 0;
    }

    function authorize(address operator, uint128 perPayment, uint128 dailyLimit, uint128 totalLimit, uint64 expiresAt) external onlyOwner {
        if (operator == address(0) || sessions[operator].expiresAt != 0 || perPayment == 0 ||
            perPayment > dailyLimit || dailyLimit > totalLimit ||
            expiresAt <= block.timestamp || expiresAt > block.timestamp + 7 days) revert InvalidConfiguration();
        sessions[operator] = Session(perPayment, dailyLimit, totalLimit, 0, expiresAt, false);
        emit SessionAuthorized(operator, expiresAt, perPayment, dailyLimit, totalLimit);
    }

    function allowProvider(address operator, address provider, bool allowed) external onlyOwner {
        if (provider == address(0) || sessions[operator].expiresAt == 0) revert InvalidConfiguration();
        providerAllowed[operator][provider] = allowed;
        emit ProviderPermission(operator, provider, allowed);
    }

    function revoke(address operator) external onlyOwner {
        if (sessions[operator].expiresAt == 0) revert InvalidConfiguration();
        sessions[operator].revoked = true;
        emit SessionRevoked(operator);
    }

    function setPaused(bool value) external onlyOwner {
        paused = value;
        emit EmergencyPaused(value);
    }

    function deposit(uint256 amount) external nonReentrant {
        if (!token.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        emit Deposited(msg.sender, amount);
    }

    function withdraw(address receiver, uint256 amount) external onlyOwner nonReentrant {
        if (receiver == address(0)) revert InvalidConfiguration();
        if (!token.transfer(receiver, amount)) revert TransferFailed();
        emit Withdrawn(receiver, amount);
    }

    function pay(bytes32 requestId, address provider, uint128 amount) external nonReentrant {
        Session storage session = sessions[msg.sender];
        if (paused || session.revoked || block.timestamp >= session.expiresAt) revert SessionInactive();
        if (!providerAllowed[msg.sender][provider]) revert ProviderDenied();
        if (requestId == bytes32(0) || paid[requestId]) revert AlreadyPaid();
        uint256 day = block.timestamp / 1 days;
        if (amount == 0 || amount > session.perPayment ||
            uint256(dailySpent[msg.sender][day]) + amount > session.dailyLimit ||
            uint256(session.totalSpent) + amount > session.totalLimit) revert LimitExceeded();
        paid[requestId] = true;
        dailySpent[msg.sender][day] += amount;
        session.totalSpent += amount;
        if (!token.transfer(provider, amount)) revert TransferFailed();
        emit PaymentSettled(requestId, msg.sender, provider, amount);
    }
}
